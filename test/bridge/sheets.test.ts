// Music Companion's Sheets over the bridge (S6a; docs/BRIDGE.md "Sheets (Music Companion)"): the fifth collection,
// bridge_sheets, added by its whole name and only ever read; op=sheets, op=sheetTunes, op=sheetBlob; and the `tunes`
// up table, opaque like companion. Against the fake driver, as function.test.ts.
import { describe, it, expect, beforeEach } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import { Binary } from 'mongodb';
import { handle, coll, Confined } from '../../netlify/lib/bridge';
import {
  BATCH_MAX, BRIDGE_DB, BRIDGE_PATH, COLLECTIONS, ENVELOPE_MAX_BYTES, SHEET_BLOB_KEY, SHEET_BLOB_TYPES, SHEET_PARTS_MAX, SHEET_TUNES_MAX,
  SHEET_TUNES_REPLY_MAX_BYTES, ROW_ID, TRAVELS, UP_TABLES, envelopeProblem, type Envelope,
} from '../../src/bridge/protocol';
import { FakeMongo } from './fake-mongo';

const TOKEN = 'a-long-random-token';
const BASE = `https://flowstate.example${BRIDGE_PATH}`;
let mongo: FakeMongo;
const deps = () => ({ env: { BRIDGE_TOKEN: TOKEN, BRIDGE_MONGODB_URI: 'mongodb://fake' }, client: async () => mongo, now: () => 1_700_000_000_000 });
const get = (q: string, token: string | null = TOKEN) =>
  new Request(`${BASE}?${q}`, { headers: token === null ? {} : { authorization: `Bearer ${token}` } });
const post = (q: string, body: unknown) =>
  new Request(`${BASE}?${q}`, { method: 'POST', headers: { 'content-type': 'application/json', authorization: `Bearer ${TOKEN}` }, body: JSON.stringify(body) });
const read = async (r: Response) => ({ status: r.status, body: await r.json(), cache: r.headers.get('cache-control') });
const status = async (q: string) => (await handle(get(q), deps())).status;
const sheets = () => mongo.rows(BRIDGE_DB, 'bridge_sheets');

// Ridgeline example data: one Real Book sheet of 460 pages, two tunes on it.
const SHEET = '01JD0REALBOOK0000000000000';
const INDEX = {
  _id: 'songbook:index', world: 'songbook', stamp: 'mc-sheets-3',
  sheets: [{ id: SHEET, name: 'The Real Book', pages: 460, hash: 'a'.repeat(64), pageOffset: 1 }],
  tunes: [{ id: '01JD0AUTUMN', rev: 4 }, { id: '01JD0BLUEBOSSA', rev: 2 }],
  trashed: [{ id: '01JD0GONE', at: 1_800_000_000_000 }],
  blobs: [{ key: `page.${SHEET}.30`, parts: 1, bytes: 6, type: 'image/png' }],
  refused: [{ id: 'b6f1c1de-0000-4000-8000-000000000000', reason: 'no sheet' }],
};
const tune = (id: string, rev: number, extra: Record<string, unknown> = {}) =>
  ({ _id: `songbook:tune:${id}`, world: 'songbook', id, rev, row: { id, sheetId: SHEET, pages: [30], title: id, bpm: 120, ...extra } });
const PNG = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a]);
const pageBlob = (n = 30) => ({ _id: `songbook:blob:page.${SHEET}.${n}:0`, world: 'songbook', key: `page.${SHEET}.${n}`, part: 0, type: 'image/png', bytes: PNG.length, data: PNG });

beforeEach(() => {
  mongo = new FakeMongo();
  mongo.seed(BRIDGE_DB, 'bridge_worlds', [
    { _id: 'eastwinds', name: 'East Winds', kind: 'novel' }, { _id: 'songbook', name: 'Songbook', kind: 'songs' },
  ]);
  mongo.touched = [];
});

describe('LS-S6a-1 the fifth collection, by its whole name', () => {
  it('LS-S6a-1 coll() allows bridge_sheets and still refuses every near name, every other name and every other database', () => {
    expect(COLLECTIONS).toEqual(['bridge_worlds', 'bridge_down', 'bridge_up', 'bridge_clips', 'bridge_sheets']);
    expect(() => coll(mongo, BRIDGE_DB, 'bridge_sheets')).not.toThrow();
    for (const name of [
      'bridge_sheet', 'bridge_sheets2', 'bridge_sheetsx', 'bridge_sheets ', ' bridge_sheets', 'Bridge_sheets', 'BRIDGE_SHEETS',
      'bridge_sheets.index', 'bridge_sheets.blob', 'sheets', 'tunes', 'bridge_tunes', 'bridge_', 'bridge', 'bridge_other',
      'characters', 'system.users', '',
    ]) expect(() => coll(mongo, BRIDGE_DB, name as never), name).toThrow(Confined);
    for (const db of ['admin', 'novel_companion', 'music_companion', 'flowstate', 'flowstate_bridge2', 'local', '']) {
      expect(() => coll(mongo, db, 'bridge_sheets'), db).toThrow(Confined);
    }
    // coll() hands out a collection and reads nothing; only the seeded registry is in the fake
    expect(mongo.touched).toEqual([]);
    expect([...mongo.data.keys()]).toEqual([`${BRIDGE_DB}.bridge_worlds`]);
  });
  it('LS-S6a-1 a whole Sheets session touches only flowstate_bridge, and bridge_sheets only to read', async () => {
    mongo.seed(BRIDGE_DB, 'bridge_sheets', [INDEX, tune('01JD0AUTUMN', 4), pageBlob()]);
    mongo.touched = [];
    await handle(get('op=sheets&world=songbook'), deps());
    await handle(get('op=sheetTunes&world=songbook&ids=01JD0AUTUMN,nope'), deps());
    await handle(get(`op=sheetBlob&world=songbook&key=page.${SHEET}.30&part=0`), deps());
    await handle(post('op=up', { world: 'songbook', envelopes: [{ world: 'songbook', table: 'tunes', id: '01JD0AUTUMN', rev: 5, row: { id: '01JD0AUTUMN' } }] }), deps());
    expect(mongo.touched.length).toBeGreaterThan(0);
    for (const t of mongo.touched) {
      expect(t.db).toBe(BRIDGE_DB);
      expect(['bridge_worlds', 'bridge_up', 'bridge_sheets']).toContain(t.coll);
    }
    expect([...mongo.data.keys()].every(k => k.startsWith(`${BRIDGE_DB}.`))).toBe(true);
  });
});

describe('LS-S6a-2 op=sheets', () => {
  it('LS-S6a-2 answers the index document\'s fields (never its _id), then unchanged on the same stamp', async () => {
    mongo.seed(BRIDGE_DB, 'bridge_sheets', [INDEX]);
    const a = await read(await handle(get('op=sheets&world=songbook'), deps()));
    const { _id, ...fields } = INDEX;
    expect(a).toEqual({ status: 200, cache: 'no-store', body: fields });
    const b = await read(await handle(get('op=sheets&world=songbook&stamp=mc-sheets-3'), deps()));
    expect(b).toEqual({ status: 200, cache: 'no-store', body: { world: 'songbook', stamp: 'mc-sheets-3', unchanged: true } });
    const c = await read(await handle(get('op=sheets&world=songbook&stamp=mc-sheets-2'), deps()));
    expect(c.body.sheets).toEqual(INDEX.sheets);
  });
  it('LS-S6a-2 404 before the Mac\'s first publish, for a world not registered, and for a novel world', async () => {
    expect(await status('op=sheets&world=songbook')).toBe(404);
    // an index document under another world's id is never served for this one
    mongo.seed(BRIDGE_DB, 'bridge_sheets', [{ ...INDEX, _id: 'eastwinds:index', world: 'eastwinds' }]);
    mongo.touched = [];
    expect(await status('op=sheets&world=nowhere')).toBe(404);
    expect(await status('op=sheets&world=eastwinds')).toBe(404);
    expect(mongo.touched.filter(t => t.coll === 'bridge_sheets')).toEqual([]);
    // a document at the id that says another world is not the index
    mongo.seed(BRIDGE_DB, 'bridge_sheets', [{ ...INDEX, world: 'eastwinds' }]);
    expect(await status('op=sheets&world=songbook')).toBe(404);
  });
  it('LS-S6a-2 401 without the token, and nothing is read', async () => {
    mongo.seed(BRIDGE_DB, 'bridge_sheets', [INDEX]);
    mongo.touched = [];
    for (const q of ['op=sheets&world=songbook', 'op=sheetTunes&world=songbook&ids=a', `op=sheetBlob&world=songbook&key=page.${SHEET}.30&part=0`]) {
      for (const t of [null, 'wrong', '']) {
        const r = await read(await handle(get(q, t), deps()));
        expect(r.status).toBe(401);
        expect(r.cache).toBe('no-store');
      }
    }
    expect(mongo.touched).toEqual([]);
  });
  it('LS-S6a-2 a bad world or stamp is 400; a stamp absent or empty is no stamp', async () => {
    expect(await status('op=sheets&world=Song%20book')).toBe(400);
    expect(await status('op=sheets&world=songbook&stamp=%24where')).toBe(400);
    expect(await status('op=sheets')).toBe(400);
    mongo.seed(BRIDGE_DB, 'bridge_sheets', [INDEX]);
    for (const q of ['op=sheets&world=songbook', 'op=sheets&world=songbook&stamp=']) {
      const r = await read(await handle(get(q), deps()));
      expect(r.status, q).toBe(200);
      expect(r.body.sheets, q).toEqual(INDEX.sheets);
    }
  });
  it('LS-S6a-2 an index whose stamp the phone could not send back is 404', async () => {
    for (const stamp of [undefined, 3, '', 'has space', 'x'.repeat(81), '$where']) {
      mongo = new FakeMongo();
      mongo.seed(BRIDGE_DB, 'bridge_worlds', [{ _id: 'songbook', name: 'Songbook', kind: 'songs' }]);
      mongo.seed(BRIDGE_DB, 'bridge_sheets', [{ ...INDEX, stamp }]);
      expect(await status('op=sheets&world=songbook'), String(stamp)).toBe(404);
    }
  });
  it('LS-S6a-2 an index over 4 MiB is a plain 500, never an oversized reply', async () => {
    mongo.seed(BRIDGE_DB, 'bridge_sheets', [{ ...INDEX, trashed: Array.from({ length: 120_000 }, (_, i) => ({ id: `01JD0TRASHED${String(i).padStart(8, '0')}`, at: 1_800_000_000_000 })) }]);
    const r = await read(await handle(get('op=sheets&world=songbook'), deps()));
    expect(r).toEqual({ status: 500, cache: 'no-store', body: { error: 'index too large' } });
    // the same stamp is still answered unchanged: it carries nothing
    expect((await read(await handle(get('op=sheets&world=songbook&stamp=mc-sheets-3'), deps()))).body.unchanged).toBe(true);
  });
});

describe('LS-S6a-3 op=sheetTunes', () => {
  beforeEach(() => mongo.seed(BRIDGE_DB, 'bridge_sheets', [INDEX, tune('a', 1), tune('b', 7, { marks: [{ x0: 0.1, x1: 0.2 }] }), tune('c', 3)]));
  const ask = async (ids: string) => read(await handle(get(`op=sheetTunes&world=songbook&ids=${ids}`), deps()));

  it('LS-S6a-3 answers the asked tunes in the order asked, skipping unknown ids', async () => {
    const r = await ask('c,nope,a,b');
    expect(r.status).toBe(200);
    expect(r.cache).toBe('no-store');
    expect(r.body).toEqual({ tunes: [
      { id: 'c', rev: 3, row: tune('c', 3).row },
      { id: 'a', rev: 1, row: tune('a', 1).row },
      { id: 'b', rev: 7, row: tune('b', 7, { marks: [{ x0: 0.1, x1: 0.2 }] }).row },
    ] });
    expect((await ask('nope')).body).toEqual({ tunes: [] });
  });
  it('LS-S6a-3 at most 50 ids: 50 answered, 51 refused with 400', async () => {
    const fifty = Array.from({ length: SHEET_TUNES_MAX }, (_, i) => `t${i}`);
    expect(SHEET_TUNES_MAX).toBe(50);
    expect((await ask(fifty.join(','))).status).toBe(200);
    expect((await ask([...fifty, 'a'].join(','))).status).toBe(400);
  });
  it('LS-S6a-3 a malformed id list is 400: empty, an empty id, a bad id, a duplicate, an operator', async () => {
    for (const ids of ['', ',', 'a,', ',a', 'a,,b', 'a%20b', 'bad%2Fid', 'a,a', '%24ne', 'x'.repeat(121)]) {
      expect((await ask(ids)).status, ids).toBe(400);
    }
    expect(await status('op=sheetTunes&world=songbook')).toBe(400);
    expect(await status('op=sheetTunes&world=nowhere&ids=a')).toBe(404);
    expect(await status('op=sheetTunes&world=eastwinds&ids=a')).toBe(404);
  });
  it('LS-S6a-3 never answers a tune of another world, nor the index or a blob by its id', async () => {
    mongo.seed(BRIDGE_DB, 'bridge_sheets', [
      { ...tune('x', 1), _id: 'songbook:tune:x', world: 'eastwinds' },
      pageBlob(),
    ]);
    const r = await ask(`x,index,blob:page.${SHEET}.30:0,a`);
    expect(r.body.tunes.map((t: { id: string }) => t.id)).toEqual(['a']);
  });
  it('LS-S6a-3 the answer stays under 4 MiB: fewer returned, in order, the rest named in more', async () => {
    // the Mac writes tune documents itself, so a heavy book could be large; 50 of about 100 KB do not fit in 4 MiB
    const ids = Array.from({ length: 50 }, (_, i) => `big${i}`);
    mongo.seed(BRIDGE_DB, 'bridge_sheets', ids.map(id => tune(id, 1, { chart: 'x'.repeat(100_000) })));
    const res = await handle(get(`op=sheetTunes&world=songbook&ids=${ids.join(',')}`), deps());
    const text = await res.text();
    expect(Buffer.byteLength(text)).toBeLessThan(SHEET_TUNES_REPLY_MAX_BYTES);
    const body = JSON.parse(text) as { tunes: { id: string }[]; more: string[] };
    expect(body.tunes.length).toBeGreaterThan(30);
    expect(body.tunes.length).toBeLessThan(50);
    expect([...body.tunes.map(t => t.id), ...body.more]).toEqual(ids);
    // the phone asks again for the rest, and gets them
    const again = await read(await handle(get(`op=sheetTunes&world=songbook&ids=${body.more.join(',')}`), deps()));
    expect(again.body.tunes.map((t: { id: string }) => t.id)).toEqual(body.more);
    expect(again.body.more).toBeUndefined();
  });
  it('LS-S6a-3 a single tune too big for any answer is named in tooBig, so it is never asked for again', async () => {
    mongo.seed(BRIDGE_DB, 'bridge_sheets', [tune('huge', 1, { chart: 'x'.repeat(SHEET_TUNES_REPLY_MAX_BYTES) })]);
    expect((await ask('a,huge,c,nope')).body).toEqual({
      tunes: [{ id: 'a', rev: 1, row: tune('a', 1).row }, { id: 'c', rev: 3, row: tune('c', 3).row }], tooBig: ['huge'],
    });
    // tooBig and more are each sent only when not empty
    expect(Object.keys((await ask('a,c')).body)).toEqual(['tunes']);
  });
});

describe('LS-S6a-4 op=sheetBlob', () => {
  const blob = (q: string) => handle(get(`op=sheetBlob&world=songbook&${q}`), deps());
  const HASH = '0123456789abcdef';
  const backing = (part: number, data: unknown) => ({
    _id: `songbook:blob:backing.01JD0AUTUMN.${HASH}:${part}`, world: 'songbook', key: `backing.01JD0AUTUMN.${HASH}`, part, type: 'audio/mp4', bytes: 3, data,
  });

  it('LS-S6a-4 answers the bytes and type of one part, page and backing track, Buffer or BSON Binary', async () => {
    mongo.seed(BRIDGE_DB, 'bridge_sheets', [pageBlob(), backing(0, Buffer.from([1, 2, 3])), backing(1, new Binary(Buffer.from([4, 5, 6])))]);
    const p = await blob(`key=page.${SHEET}.30&part=0`);
    expect(p.status).toBe(200);
    expect(p.headers.get('content-type')).toBe('image/png');
    expect(p.headers.get('cache-control')).toBe('no-store');
    expect(Buffer.from(await p.arrayBuffer())).toEqual(PNG);
    const a0 = await blob(`key=backing.01JD0AUTUMN.${HASH}&part=0`);
    expect(a0.headers.get('content-type')).toBe('audio/mp4');
    expect([...new Uint8Array(await a0.arrayBuffer())]).toEqual([1, 2, 3]);
    const a1 = await blob(`key=backing.01JD0AUTUMN.${HASH}&part=1`);
    expect([...new Uint8Array(await a1.arrayBuffer())]).toEqual([4, 5, 6]);
  });
  it('LS-S6a-4 404 when the part is absent, the world unknown, or the world a novel', async () => {
    mongo.seed(BRIDGE_DB, 'bridge_sheets', [pageBlob()]);
    expect((await blob(`key=page.${SHEET}.31&part=0`)).status).toBe(404);
    expect((await blob(`key=backing.01JD0AUTUMN.${HASH}&part=2`)).status).toBe(404);
    expect(await status(`op=sheetBlob&world=nowhere&key=page.${SHEET}.30&part=0`)).toBe(404);
    expect(await status(`op=sheetBlob&world=eastwinds&key=page.${SHEET}.30&part=0`)).toBe(404);
  });
  it('LS-S6a-4 400 on a bad key or part', async () => {
    for (const q of [
      'key=&part=0', `key=page.${SHEET}.30`, `key=page.${SHEET}.30&part=`, `key=page.${SHEET}.30&part=-1`, `key=page.${SHEET}.30&part=01`,
      `key=page.${SHEET}.30&part=1`, `key=backing.01JD0AUTUMN.${HASH}&part=${SHEET_PARTS_MAX}`, `key=backing.01JD0AUTUMN.${HASH}&part=1.5`,
      `key=page.${SHEET}&part=0`, `key=page.${SHEET}.030&part=0`, `key=page.${SHEET}.0&part=0`, `key=page.${SHEET}.10000&part=0`, `key=page.${SHEET}.x&part=0`, 'key=page..30&part=0',
      `key=backing.01JD0AUTUMN.${HASH.toUpperCase()}&part=0`, `key=backing.01JD0AUTUMN.${HASH}0&part=0`, 'key=backing.01JD0AUTUMN&part=0',
      `key=clip.${SHEET}.30&part=0`, `key=PAGE.${SHEET}.30&part=0`, `key=page.${SHEET}.30%20&part=0`, `key=page.a%2Fb.30&part=0`,
    ]) expect((await blob(q)).status, q).toBe(400);
  });
  it('LS-S6a-4 can never read a document of another kind: index or tune ids through the key are refused', async () => {
    mongo.seed(BRIDGE_DB, 'bridge_sheets', [INDEX, tune('01JD0AUTUMN', 4), pageBlob()]);
    mongo.touched = [];
    for (const key of [
      'index', 'songbook:index', 'tune:01JD0AUTUMN', 'songbook:tune:01JD0AUTUMN', `page.${SHEET}.30:0`,
      `page.x:tune:01JD0AUTUMN.0`, `page.x.0:..:index`, '../index', `page.${SHEET}.30:0:index`, 'tune', 'blob:index',
    ]) expect((await blob(`key=${encodeURIComponent(key)}&part=0`)).status, key).toBe(400);
    expect(mongo.touched.filter(t => t.coll === 'bridge_sheets')).toEqual([]);
    // and no key the pattern takes can spell the index's or a tune's id: every one is built under `<world>:blob:`
    for (const key of ['index', 'tune:a', 'songbook:index', 'a:b']) expect(SHEET_BLOB_KEY.test(key)).toBe(false);
    expect(SHEET_BLOB_KEY.test(`page.${SHEET}.30`) && ROW_ID.test(`page.${SHEET}.30`)).toBe(true);
    // PDF pages from 1 to 9999
    expect([0, 1, 9999, 10000].map(n => SHEET_BLOB_KEY.test(`page.${SHEET}.${n}`))).toEqual([false, true, true, false]);
    expect(SHEET_BLOB_KEY.test(`backing.b6f1c1de-0000-4000-8000-000000000000.${HASH}`)).toBe(true);
  });
  it('LS-S6a-4 a document at a blob id that does not say it is that part, or has no bytes, is not served', async () => {
    const id = `songbook:blob:page.${SHEET}.30:0`;
    for (const d of [
      { ...pageBlob(), world: 'eastwinds' }, { ...pageBlob(), key: `page.${SHEET}.31` }, { ...pageBlob(), part: 1 },
      { ...pageBlob(), part: '0' }, { ...pageBlob(), data: 'iVBORw0K' }, { ...pageBlob(), data: undefined },
      { ...INDEX, _id: id }, { ...tune('x', 1), _id: id },
    ]) {
      mongo = new FakeMongo();
      mongo.seed(BRIDGE_DB, 'bridge_worlds', [{ _id: 'songbook', name: 'Songbook', kind: 'songs' }]);
      mongo.seed(BRIDGE_DB, 'bridge_sheets', [{ ...d, _id: id }]);
      expect((await blob(`key=page.${SHEET}.30&part=0`)).status).toBe(404);
    }
  });
  it('LS-S6a-4 only the named types are served as stored; any other, svg and parameters included, is plain bytes', async () => {
    expect(SHEET_BLOB_TYPES).toEqual(['image/png', 'audio/mp4', 'audio/aac', 'audio/mpeg', 'audio/wav', 'audio/aiff']);
    const served = async (type: unknown) => {
      mongo = new FakeMongo();
      mongo.seed(BRIDGE_DB, 'bridge_worlds', [{ _id: 'songbook', name: 'Songbook', kind: 'songs' }]);
      mongo.seed(BRIDGE_DB, 'bridge_sheets', [{ ...pageBlob(), type }]);
      const r = await blob(`key=page.${SHEET}.30&part=0`);
      expect(r.status).toBe(200);
      return r.headers.get('content-type');
    };
    for (const t of SHEET_BLOB_TYPES) expect(await served(t)).toBe(t);
    for (const t of ['image/svg+xml', 'text/html', 'image/jpeg', 'audio/webm', 'audio/mp4; codecs=mp4a.40.2', 'IMAGE/PNG', ' image/png', 'application/json', '', undefined, 7]) {
      expect(await served(t), String(t)).toBe('application/octet-stream');
    }
  });
  it('LS-S6a-4 the binary answer is sandboxed, an attachment, and not sniffed', async () => {
    mongo.seed(BRIDGE_DB, 'bridge_sheets', [pageBlob()]);
    const r = await blob(`key=page.${SHEET}.30&part=0`);
    expect(r.headers.get('content-security-policy')).toBe("default-src 'none'; sandbox");
    expect(r.headers.get('content-disposition')).toBe('attachment');
    expect(r.headers.get('x-content-type-options')).toBe('nosniff');
    expect(r.headers.get('cache-control')).toBe('no-store');
  });
  it('LS-S6a-4 an empty part, or one whose stored bytes is not its real length, is 404; bytes absent is served', async () => {
    const one = async (d: Record<string, unknown>) => {
      mongo = new FakeMongo();
      mongo.seed(BRIDGE_DB, 'bridge_worlds', [{ _id: 'songbook', name: 'Songbook', kind: 'songs' }]);
      mongo.seed(BRIDGE_DB, 'bridge_sheets', [d]);
      return (await blob(`key=page.${SHEET}.30&part=0`)).status;
    };
    expect(await one({ ...pageBlob(), data: Buffer.alloc(0), bytes: 0 })).toBe(404);
    expect(await one({ ...pageBlob(), data: new Binary(Buffer.alloc(0)), bytes: undefined })).toBe(404);
    expect(await one({ ...pageBlob(), bytes: PNG.length + 1 })).toBe(404);
    expect(await one({ ...pageBlob(), bytes: String(PNG.length) })).toBe(404);
    expect(await one({ ...pageBlob(), bytes: undefined })).toBe(200);
    expect(await one({ ...pageBlob(), data: new Binary(PNG) })).toBe(200);
  });
});

describe('LS-S6a-5 the tunes up table', () => {
  const tuneEnv = (o: Partial<Envelope> = {}): Envelope => ({
    world: 'songbook', table: 'tunes', id: '01JD0AUTUMN', rev: 1_800_000_000_100,
    row: { id: '01JD0AUTUMN', sheetId: SHEET, pages: [30], title: 'Autumn Leaves', bpm: 132, bpmAt: 1_800_000_000_090, have: [] },
    ...o,
  } as Envelope);
  const up = async (envelopes: unknown[], world = 'songbook') => read(await handle(post('op=up', { world, envelopes }), deps()));
  const rows = () => mongo.rows(BRIDGE_DB, 'bridge_up');

  it('LS-S6a-5 accepted in songbook and stored opaque as songbook:tunes:<id>', async () => {
    const r = await up([tuneEnv()]);
    expect(r.body.acks).toEqual([{ table: 'tunes', id: '01JD0AUTUMN', rev: 1_800_000_000_100, result: 'stored' }]);
    expect(rows().get('songbook:tunes:01JD0AUTUMN')).toEqual({
      _id: 'songbook:tunes:01JD0AUTUMN', world: 'songbook', table: 'tunes', id: '01JD0AUTUMN', rev: 1_800_000_000_100,
      deleted: false, row: tuneEnv().row, at: 1_700_000_000_000,
    });
    // never in bridge_sheets: the up table is bridge_up's
    expect(sheets().size).toBe(0);
  });
  it('LS-S6a-5 refused as table in a novel world, and nothing is written', async () => {
    const r = await up([tuneEnv({ world: 'eastwinds' }), { world: 'eastwinds', table: 'tunes', id: 'gone', rev: 2, deleted: true }], 'eastwinds');
    expect(r.body.acks.map((a: { result: string; reason?: string }) => [a.result, a.reason])).toEqual([['refused', 'table'], ['refused', 'table']]);
    expect(rows().size).toBe(0);
  });
  it('LS-S6a-5 newest rev wins, a resend is same, a delete carries no row', async () => {
    await up([tuneEnv({ rev: 20, row: { id: '01JD0AUTUMN', title: 'second' } })]);
    expect((await up([tuneEnv({ rev: 10 })])).body.acks[0].result).toBe('older');
    expect(rows().get('songbook:tunes:01JD0AUTUMN')!.row).toEqual({ id: '01JD0AUTUMN', title: 'second' });
    expect((await up([tuneEnv({ rev: 20, row: { id: '01JD0AUTUMN', title: 'second' } })])).body.acks[0].result).toBe('same');
    expect((await up([{ world: 'songbook', table: 'tunes', id: '01JD0AUTUMN', rev: 21, deleted: true }])).body.acks[0].result).toBe('stored');
    expect(rows().get('songbook:tunes:01JD0AUTUMN')).toMatchObject({ deleted: true, row: null, rev: 21 });
  });
  it('LS-S6a-5 the 64 KiB row and the batch limits hold as for every table', async () => {
    const r = await up([
      tuneEnv({ id: 'big', row: { id: 'big', marks: 'x'.repeat(ENVELOPE_MAX_BYTES) } }),
      tuneEnv({ id: 'a', row: { id: 'b' } }),
      { ...tuneEnv({ id: 'x' }), extra: 1 },
      tuneEnv({ world: 'eastwinds' }),
      tuneEnv({ id: 'bad id!', row: { id: 'bad id!' } }),
    ]);
    expect(r.body.acks.map((a: { result: string; reason?: string }) => [a.result, a.reason])).toEqual([
      ['refused', 'size'], ['refused', 'row id'], ['refused', 'field'], ['refused', 'world'], ['refused', 'id'],
    ]);
    const many = Array.from({ length: BATCH_MAX + 1 }, (_, i) => tuneEnv({ id: `t${i}`, row: { id: `t${i}` } }));
    expect((await handle(post('op=up', { world: 'songbook', envelopes: many }), deps())).status).toBe(400);
    expect(rows().size).toBe(0);
  });
  it('LS-S6a-5 near names are still refused', async () => {
    const r = await up(['tune', 'Tunes', 'tunes ', 'bridge_sheets', 'sheets', 'sheetTunes'].map((table, i) => tuneEnv({ table: table as never, id: `u${i}`, row: { id: `u${i}` } })));
    expect(r.body.acks.every((a: { result: string; reason?: string }) => a.result === 'refused' && a.reason === 'table')).toBe(true);
    expect(rows().size).toBe(0);
  });
});

describe('LS-S6a-6 FlowState never sends or accepts tunes', () => {
  it('LS-S6a-6 its own pre-send check (TRAVELS) refuses a tunes envelope; only the function\'s, in a songs world, takes it', () => {
    expect((TRAVELS as readonly string[]).includes('tunes')).toBe(false);
    expect((UP_TABLES as readonly string[]).includes('tunes')).toBe(true);
    const e = { world: 'songbook', table: 'tunes', id: '01JD0AUTUMN', rev: 5, row: { id: '01JD0AUTUMN' } };
    expect(envelopeProblem(e, 'songbook')).toBe('table');
    expect(envelopeProblem(e, 'songbook', TRAVELS, 'songs')).toBe('table');
    expect(envelopeProblem(e, 'songbook', UP_TABLES, 'novel')).toBe('table');
    expect(envelopeProblem(e, 'songbook', UP_TABLES, 'songs')).toBeNull();
  });
  it('LS-S6a-6 no code in src but the protocol spells the tunes table or the Sheets ops', () => {
    const files = (dir: string): string[] =>
      fs.readdirSync(dir, { withFileTypes: true }).flatMap(e => (e.isDirectory() ? files(path.join(dir, e.name)) : [path.join(dir, e.name)]));
    const code = (text: string) => text.replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '');
    const src = files('src').filter(f => /\.(ts|tsx)$/.test(f) && f !== path.join('src', 'bridge', 'protocol.ts'));
    expect(src.length).toBeGreaterThan(20);
    for (const f of src) expect(code(fs.readFileSync(f, 'utf8')), f).not.toMatch(/\btunes\b|bridge_sheets|sheetTunes|sheetBlob|op=sheets/);
  });
});

describe('LS-S6a-7 the function never writes or deletes in bridge_sheets', () => {
  it('LS-S6a-7 every op, good and bad, leaves bridge_sheets exactly as the Mac wrote it, and only reads it', async () => {
    mongo.seed(BRIDGE_DB, 'bridge_sheets', [INDEX, tune('a', 1), pageBlob()]);
    const before = structuredClone([...sheets().entries()]);
    mongo.touched = [];
    for (const q of [
      'op=sheets&world=songbook', 'op=sheets&world=songbook&stamp=mc-sheets-3', 'op=sheetTunes&world=songbook&ids=a,b',
      `op=sheetBlob&world=songbook&key=page.${SHEET}.30&part=0`, `op=sheetBlob&world=songbook&key=page.${SHEET}.31&part=0`, 'op=sheetBlob&world=songbook&key=index&part=0',
    ]) await handle(get(q), deps());
    for (const q of ['op=sheets&world=songbook', 'op=sheetTunes&world=songbook&ids=a', `op=sheetBlob&world=songbook&key=page.${SHEET}.30&part=0`]) {
      // a POST, or another method, to a Sheets op is not a write
      expect((await handle(new Request(`${BASE}?${q}`, { method: 'POST', headers: { authorization: `Bearer ${TOKEN}` }, body: '{}' }), deps())).status).toBe(400);
      expect((await handle(new Request(`${BASE}?${q}`, { method: 'DELETE', headers: { authorization: `Bearer ${TOKEN}` } }), deps())).status).toBe(405);
    }
    await handle(post('op=up', { world: 'songbook', envelopes: [{ world: 'songbook', table: 'tunes', id: 'a', rev: 9, row: { id: 'a' } }] }), deps());
    await handle(new Request(`${BASE}?op=clip&world=songbook&take=t1&rev=1`, { method: 'POST', headers: { authorization: `Bearer ${TOKEN}`, 'content-type': 'audio/mp4' }, body: new Uint8Array(4) }), deps());
    const onSheets = mongo.touched.filter(t => t.coll === 'bridge_sheets');
    expect(onSheets.length).toBeGreaterThan(0);
    expect(new Set(onSheets.map(t => t.op))).toEqual(new Set(['findOne', 'find']));
    expect([...sheets().entries()]).toEqual(before);
  });
});
