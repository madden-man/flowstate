// An in-memory stand-in for the few MongoDB driver calls the bridge makes (netlify/lib/bridge.ts CollLike). It
// remembers every database and collection it was asked for, so a test can assert the function stayed inside the one
// database (flowstate_bridge) and its five `bridge_` collections. Filters understood: {}, { _id }, { _id, rev: { $lt } },
// { _id: { $in } }. No real connection.
import { Binary } from 'mongodb';
import type { ClientLike, CollLike } from '../../netlify/lib/bridge';

type Doc = Record<string, unknown>;

/** structuredClone, except that a BSON Binary stays a Binary (as the real driver hands one back), where
 *  structuredClone would make it a plain object. Every other value is cloned exactly as before. */
const clone = <T>(v: T): T => {
  if (v instanceof Binary) return new Binary(Buffer.from(v.value()), v.sub_type) as T;
  if (Array.isArray(v)) return v.map(clone) as T;
  if (v && typeof v === 'object' && Object.getPrototypeOf(v) === Object.prototype) {
    return Object.fromEntries(Object.entries(v).map(([k, x]) => [k, clone(x)])) as T;
  }
  return structuredClone(v);
};

export class FakeMongo implements ClientLike {
  data = new Map<string, Map<string, Doc>>();
  touched: { db: string; coll: string; op: string }[] = [];

  rows(db: string, coll: string): Map<string, Doc> {
    const k = `${db}.${coll}`;
    if (!this.data.has(k)) this.data.set(k, new Map());
    return this.data.get(k)!;
  }
  seed(db: string, coll: string, docs: Doc[]) { for (const d of docs) this.rows(db, coll).set(String(d._id), clone(d)); }

  db(name: string) {
    return {
      collection: (coll: string): CollLike => {
        const note = (op: string) => this.touched.push({ db: name, coll, op });
        const rows = () => this.rows(name, coll);
        const match = (d: Doc, f: Doc) => Object.entries(f).every(([k, v]) => {
          if (v && typeof v === 'object' && '$lt' in (v as Doc)) return typeof d[k] === 'number' && (d[k] as number) < ((v as Doc).$lt as number);
          if (v && typeof v === 'object' && '$in' in (v as Doc)) return ((v as Doc).$in as unknown[]).includes(d[k]);
          return d[k] === v;
        });
        return {
          findOne: async f => { note('findOne'); const d = [...rows().values()].find(d => match(d, f)); return d ? clone(d) : null; },
          find: f => ({ toArray: async () => { note('find'); return [...rows().values()].filter(d => match(d, f)).map(d => clone(d)); } }),
          updateOne: async (f, u) => {
            note('updateOne');
            const d = [...rows().values()].find(d => match(d, f));
            if (!d) return { matchedCount: 0 };
            Object.assign(d, clone((u as { $set: Doc }).$set));
            return { matchedCount: 1 };
          },
          insertOne: async doc => {
            note('insertOne');
            const id = String(doc._id);
            if (rows().has(id)) throw Object.assign(new Error('E11000 duplicate key'), { code: 11000 });
            rows().set(id, clone(doc));
            return { insertedId: id };
          },
        };
      },
    };
  }
}
