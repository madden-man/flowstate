# The bridge (PLAN-WORLDS.md section 5, W2; one shared database since 2026-11-25)

One Netlify function, `bridge`, on the FlowState site. The phone reaches it same origin at `/.netlify/functions/bridge`, only from `src/bridge/`, and only once a bridge token is pasted in Settings and a world is worn. It is the only thing on the web that holds the Atlas string.

- Function: `netlify/functions/bridge.mts` (the driver and the environment), `netlify/lib/bridge.ts` (the handler, tested against a fake driver in `test/bridge/function.test.ts`).
- Protocol: `src/bridge/protocol.ts`, shared by the phone and the function, so every limit and allow-list is written once.

## What it may touch

One database, `flowstate_bridge` (`BRIDGE_DB` in `src/bridge/protocol.ts`; Tommy, 2026-11-25: one shared database), and in it only these five collections:

| Collection | Written by | The function | Read by |
|---|---|---|---|
| `bridge_worlds` | the desktop apps: Novel Companion a row a bible, Music Companion Songbook's | reads (the registry) | the function |
| `bridge_down` | the desktop apps, each its own worlds' pockets | reads (a world's pocket) | the function |
| `bridge_up` | the function | reads and writes (envelopes) | Novel Companion: its own worlds' `pages`, `messages`, `inquiries` and `songs` (a stub on each character a song names). Music Companion: `songs` and `takes` from every world, and `companion` (its phone app's songs). |
| `bridge_clips` | the function | reads and writes (a take's audio, W6) | Music Companion, every clip, any world; it removes a clip once pulled |
| `bridge_sheets` | Music Companion's Mac, with its own Atlas user (S6) | reads only, never writes or deletes (below) | Music Companion's phone app, through the function |

`coll()` in the handler refuses any other database (Novel Companion's `novel_companion` and Music Companion's `music_companion` included: neither is reachable through the function) and any other collection name. Each collection is listed by its whole name; no prefix, pattern or request parameter names one. A world is a `bridge_worlds` row with a kind it knows (`novel` or `songs`); its kind says which app writes its pocket and no longer picks a database. An unknown world is refused (`404`), and nothing is read or written for it. Every stored envelope carries its `world` and `table`, which is how each app finds its own: a song written in East Winds is one row in `bridge_up`, read by Music Companion whole and by Novel Companion for its stub.

## The protocol

Every request: `Authorization: Bearer <BRIDGE_TOKEN>`. A missing or wrong token, or none set on the site, is `401` and nothing is read or written (compared in constant time over SHA-256 digests). Every answer: `cache-control: no-store`.

| Request | Answer |
|---|---|
| `GET ?op=worlds` | `{ worlds: [{ id, name, kind }] }` from the one registry |
| `GET ?op=pocket&world=<id>&stamp=<s>` | `{ world, stamp, unchanged: true }` when the phone's stamp is the pocket's; else `{ world, stamp, pocket }`; `404` for no world or no pocket yet |
| `POST ?op=up`, body `{ world, envelopes }` | `{ acks }`, one an envelope, in order |
| `POST ?op=clip&world=<id>&take=<id>&rev=<n>`, body the audio, `content-type: audio/*` | `{ take, result }`; stored in `bridge_clips` as `{ _id: "<world>:<take>", world, take, rev, type, bytes, audio, at }` |
| `GET ?op=sheets`, `?op=sheetTunes`, `?op=sheetBlob` | Music Companion's Sheets, read from `bridge_sheets`: "Sheets (Music Companion)" below |

**Envelope:** `{ world, table, id, rev, deleted?, row? }`. `table` is one of `pages`, `messages`, `inquiries`, `songs`, `takes` (FlowState's, `TRAVELS`) or `companion` and `tunes` (Music Companion's phone app only, in a `songs` world, below; `UP_TABLES` is the function's list); `id` matches `[A-Za-z0-9._:-]{1,120}`; `rev` a positive whole number; `row.id` equals `id`; a delete carries no row. Stored in `bridge_up` as `{ _id: "<world>:<table>:<id>", world, table, id, rev, deleted, row, at }`.

**Ack:** `{ table, id, rev, result, reason? }`. `stored`: written. `same`: that rev was already there (a resend after a lost answer); nothing rewritten. `older`: a newer rev is there; this one dropped. `refused`: a check failed (`reason` names it); nothing written. The first three let the phone clear its outbox entry; a refused one waits.

**Limits:** 64 KiB a row, 200 envelopes a batch, 1 MiB a body, 4 MiB a clip. A send as the app is hidden keeps its body under 60 KiB (the keepalive budget is 64 KiB for every keepalive request in flight).

**What a row holds** (`src/bridge/up.ts`, only the fields named there leave the phone): a council or question page (`id, kind, title, state, createdAt, updatedAt, answeredAt, resolvedByTap, seats, reading, chips, asked, year`); a council or question line (`id, pageId, at, updatedAt, voiceId, text, replyTo, kept, wise, paper`); a kept journal line alone (`id, at, updatedAt, text, wise, kept, kind: "kept", date, year, chips`: never its page, its title or its other lines); a question researched (`id, askedAt, question, state, pageId` and the picked papers' public record); a song (`id, createdAt, updatedAt, title, lyric, sections, key, bpm, characterIds`); a take without its audio.

**How a question reads in the rows** (W4; no new table, only the page and line rows above):

- Answered on the phone ("This answers it"): the question's page row with `state: "answered"` and `answeredAt`, and a line row with `pageId` the question's id, `wise: true` and `text` the decision. With more than one wise line, the newest by `at` is the decision.
- Resolved on the phone (the word Resolve): `state: "answered"` and `resolvedByTap: true`; there may be no wise line (decided, no words).
- Taken back: the same page again with `state: "open"`. That is also how the phone reopens a question the bible decided: "Not the answer" on the bible's own decision line sends the page open and nothing else.
- Asked on the phone: a page row with `kind: "question"`, `state: "open"`, an id the bible does not have (a UUID), `title` the question and `year` the year worn.
- The bible's own decision line (`d:<questionId>`) came down and is never sent back, whatever is written to it on the phone.
- Down, the newer change wins: a question in the pocket sets the page's state only when its `changedAt` is at or after the page's own `updatedAt` on the phone (down writes `updatedAt` to that `changedAt`). So a pocket still saying decided after he took the decision back changes nothing until the bible changes the question again. Whenever the pocket sets a page answered, the decision line is wise again; whenever it reopens one, the line stays but is no longer wise.
- A council carries `reading` (`"in"` or `"about"`, absent is about). On a page or a kept line, `year` is the story year; `null` means the whole book; absent means no year is known (written before the world's first pocket). A kept line carries `chips`. A question researched carries `pageId` on the inquiry and `asked.inquiryId` on the page.

**The pocket** (`flowstate_bridge.bridge_down`, `{ _id: <worldId>, stamp, pocket }`, written by Novel Companion in W3 for each bible and Music Companion in W7 for Songbook): for a novel `{ kind: "novel", characters: [{ id, fullName, firstName, chineseName?, familyColour?, born?, died? }], places, chapters, events, storyYear?, span?, questions: [{ id, question, state: "open" | "decided", decision?, changedAt }] }`; for Songbook `{ kind: "songs", songs: [{ id, title }] }`. The registry row (`flowstate_bridge.bridge_worlds`): `{ _id: <worldId>, name, kind }`, kind `novel` or `songs`. World ids are unique across both apps (one collection).

## Songs, takes and clips (W6; what Music Companion reads, W7)

**Titles.** Songbook's pocket titles begin with Music Companion's work date (`"2026-11-25 The grey coat"`); the phone shows them without it, and a song written on from the pocket goes up titled without it (Music Companion drops a leading date on a title sent up, and keeps its own).

**A song row** (`table: "songs"`, `SongRow` in protocol.ts): `{ id, createdAt, updatedAt, title, lyric, sections, key?, bpm?, characterIds?, lyricAt?, lyricFrom? }`. `lyric` is the whole lyric, lines separated by `\n`; a blank line starts a section. `sections` is `[{ line, name }]`, `line` the 0-based index in `lyric.split("\n")` of a section's first line and `name` one of `Verse`, `Chorus`, `Bridge` from the phone's chips, or any name a Mac `[Name]` line carried (below); an unnamed section is not listed. `key` is unused so far (a take carries its own). `bpm` is the tempo he tapped, a whole number from 30 to 300. `characterIds` only in a novel world, ids from that bible's pocket.

**Lyrics both ways (added after W7's review; the one shape change, additive).** Every time here is epoch milliseconds, as every time on the phone's rows is.

- Songbook's pocket carries each Mac song's lyric: `songs: [{ id, title, lyric?, lyricAt? }]`, `lyricAt` the Mac's time of the lyric's last change. A song opened on the phone from the pocket starts with the pocket's lyric (never empty unless the Mac's is) and remembers that `lyricAt` as its `lyricFrom`.
- A song row's `lyricAt` is when the lyric itself last changed on the phone (absent if he never edited it there); `lyricFrom` is the pocket `lyricAt` his text started from (absent if it started from nothing: a song born on the phone). The sections are part of the lyric (on the Mac a name is a `[Name]` line, and its lyric hash includes them), so a section named, changed or cleared from a chip, or a section started or joined by a blank rule, moves `lyricAt` (Tommy, 2026-11-25, the review of PR #112). A rename of the song, the key, the tempo and the Character chip never move either.
- A later pocket with a newer `lyricAt` than the song's `lyricFrom` replaces the phone's lyric only if the phone has no unsent lyric edit (a `lyricAt` of its own while the row still waits to go up); taken, `lyricFrom` becomes the pocket's `lyricAt` and the phone's own `lyricAt` is cleared. What he typed is never overwritten; what came down is never sent back.
- A pocket whose newer lyric was passed over for an unsent edit is not marked as read: the phone keeps its old stamp, so the same pocket comes down again once the edit has gone up.
- The phone always sends `lyricAt` and `lyricFrom` as epoch milliseconds (Music Companion also accepts ISO). `lyricFrom` is exactly the pocket `lyricAt` value the phone's text started from, copied, never rounded or re-read.
- **Section lines.** The pocket `lyric` is the Mac's text, its sections written as `[Name]` lines inside it, and the Mac rebuilds such lines from a phone row's `sections` (each a `[Name]` line above the line it starts on). On the phone a pocket lyric is read with each exact `[Name]` line (brackets, the name trimmed, nothing else on the line) taken out of the text and kept as that line's section name; any name survives, not only Verse, Chorus and Bridge, and a name at the very end stands past the last line. So a pocket lyric sent back unedited rebuilds to the identical Mac text (`test/songs/songs.test.ts`, the round trip). A line such as ` [aside]` or `[ aside ]`, which the Mac would not write back the same, stays as text, and so does a lyric made of section lines alone (the phone's lyric always has a line, so it could not give `[Verse]` back without a line under it). The phone never drops a `[Name]` line it was not asked to: names stacked on one line keep their order, an edit anywhere carries every name to where its line went (a section joined into the one above keeps its name over its own line), and a chip replaces or clears only a Verse, Chorus or Bridge, never a name from the Mac. So an edit to one line sends back the Mac's text with that line changed and nothing else (`test/songs/songs.test.ts`, the property over two hundred Mac lyrics).
- Music Companion applies a phone lyric only when its `lyricAt` is newer than its own and its `lyricFrom` matches its current text's time (or its lyric is empty); otherwise it adds the phone's text once under a `[From the phone]` section. It also takes a phone edit as an edit of its current text when the Mac still holds exactly the phone text it last took, so a run of phone edits on a song born on the phone needs no pocket read in between (Music Companion `worlds-w7` 95ab373; nothing for the phone to do).

**A take row** (`table: "takes"`), without its audio: `{ id, songId?, at, seconds, audioType, pitch, key?, bpm?, lineId?, lineText? }`.

- `songId` absent: a loose hum. A loose hum given a title becomes a song: a new song row, and the take sent again with `songId`.
- `at` is when it was recorded (epoch ms). `seconds` its length, to a tenth, at most 180.
- `pitch`: one number every 0.05 s, evenly over `seconds`: a MIDI note number (69 is A4, 57 is A3) to two decimals, `0` where no pitch was heard. Three minutes is 3600 numbers.
- `key`: print such as `"G minor"` or `"F# major"` (tonic as Music Companion's key finder spells it, then `major` or `minor`); absent when the key finder's confidence was under 0.15 or less than two seconds was sung.
- **`lineText` is the pinned line's text, and Music Companion prefers it over `lineId`.** `lineId` is the 0-based index of the lyric line the take is pinned to, in `lyric.split("\n")`, written as a decimal string** (`"0"` is the first line), as the song stood when this take row was sent. `lineText` is that line's text at the same moment, so a reader can show the line without the lyric, and can find it again if the lyric it holds is newer or older than the take (the index can be stale against a different lyric version; the text is the safer key). The phone keeps both current: when lines come or go above a pinned take, the take is re-pinned and sent again. Both absent: loose on its song.
- `audioType` is the clip's type, parameters dropped: see below.

**Ids.** A song's and a take's id made on the phone is a UUID from `crypto.randomUUID()` (36 characters, `[0-9a-f-]`), so it always matches Music Companion's file-name rule `[A-Za-z0-9_-][A-Za-z0-9._-]{0,119}`. A song first made on the Mac keeps the id its pocket gave it: written on from the phone, it goes up under that id, never a new one. **A song or take keeps its id for life.** A song moved to another world (W6, "Move to") arrives under the new world with the same ids, its takes too; the old world sends a delete for each. **The same id arriving under another world is the same song moved: Music Companion must not read the delete under the old world as the song's end** (order of arrival is not guaranteed). The revs settle it: the phone deletes the old copy first and then writes the song and every take under the new world again, so **every envelope of a move under the new world has a rev newer than every delete under the old**; take the newest rev across worlds for an id. A song is gone only when it is deleted under the world that sent it last (the newest rev for its id, across every world, is a delete).

**Moving a song** (W6, from the song page, "Move to"; `src/model/move.ts`). Only a song moves, with every take of it; a loose hum never does, and his own pages are never a place a song goes or comes from (they have no Songs, and the phone never hands them to the bridge). On the phone, in this order: the destination notebook is written whole (the song and every take, audio and all, same ids) and read back and checked; only then are the old world's copies deleted; then the destination's song and takes are written once more, so their envelopes under the new world are newer than the deletes under the old. A stop anywhere leaves the song in one notebook at least, never in neither, and the phone finishes it before its next carry (and before another move), carrying over anything the old copy gained after the stop. A song half moved and moved again finishes the first move instead, so it is never in two worlds. A novel's `characterIds` are kept on the phone only (tucked with that world's id) while the song is elsewhere, and come back on a move home for the characters that bible still has; a row sent under a world carries only ids of that world's bible. The old world's deletes wait in its own outbox, which the phone drains on every carry whether that world is worn or not (while some world is worn and the token is set).

**Clips** are always written to disk on the Mac before they are removed from Atlas, even when their take has since been deleted. `POST ?op=clip&world=<id>&take=<id>&rev=<take.at>`, sent only after the take's row was acknowledged, once (the phone marks it; a take moved to another world is not sent again if its clip already went, and one still owing goes under the new world). A clip over 4 MiB is never sent, and one the function answers 413, 415, 400 or 422, or `refused`, is never sent again: the phone sets it aside, the take says in print under its line that it stays on the phone, and the carry goes on (a 5xx is tried again on the next carry; only offline stops it). The phone records at 96 kbps, so three minutes is about 2.2 MB. The body is the bytes as `MediaRecorder` made them; the `content-type` header is the recorder's type and the function stores it without parameters as `type`:

- The phone asks the recorder for `audio/mp4;codecs=mp4a.40.2` (AAC in MP4) first, then `audio/mp4`, then `audio/webm;codecs=opus`, then `audio/webm`, and sends the type it got with its parameters dropped.
- **iPhone (Safari, the installed app): `audio/mp4`, AAC.** File it as `.m4a`. Not yet confirmed on Tommy's phone (W0's findings are unanswered); Safari 14.1 and later record AAC in MP4.
- **Chromium: `audio/mp4`** as well, seen in the e2e on HeadlessChrome 158 (it reports `audio/mp4`, `audio/mp4;codecs=mp4a.40.2` and `audio/webm;codecs=opus` all supported, so the phone's first choice, AAC, is what it records). An older Chromium (before about 126) records no MP4 and sends `audio/webm` (Opus): file that as `.webm`.
- Anything else `audio/*` is possible from another browser; take the extension from `type`, never assume `.m4a`.

## The companion table (Music Companion's phone app)

A second phone client, Music Companion on the phone (Music Companion's `docs/PLAN-PWA.md`, section 3), uses the same function with the same token. It reads Songbook's pocket exactly as FlowState does and writes its songs up under its own table.

| | |
|---|---|
| Table | `companion` (`OTHER_CLIENTS` in `src/bridge/protocol.ts`), in world `songbook`. The function accepts it only in a world of kind `songs` (`ONLY_IN_KIND`): in any other world it is acked `{ table: "companion", id, rev, result: "refused", reason: "table" }` and nothing is written |
| Written by | Music Companion's phone app only. FlowState never writes or reads it: its outbox goes by `TRAVELS`, its own pre-send check is `TRAVELS` (the function alone passes `UP_TABLES`), and a stray outbox row of any table it does not send leaves the outbox unsent (`test/bridge/outbox.test.ts`) |
| Read by | The Mac (Music Companion), from `bridge_up`, beside `songs` and `takes` |
| The row | Opaque to the function: only the envelope rules (id, `row.id` equals `id`, world, rev, 64 KiB, the token). Its shape is Music Companion's (`src/shared/domain/`): the whole song as the phone holds it |
| Stored | `bridge_up` as `{ _id: "songbook:companion:<id>", world, table: "companion", id, rev, deleted, row, at }` |

**Why not `songs`.** `bridge_up` keeps one envelope per world, table and id, newest rev wins. Were the phone app to write `songs`, a FlowState edit to the same song would overwrite the phone app's fuller row (progressions, notes, time signature) before the Mac had read it, and with the Mac closed for a day that row would be gone. Under its own table both rows wait side by side and the Mac merges each as it arrives. Ids follow the rule above: the Mac's id for a song that came from the pocket, a UUID for one born on the phone, for life.

Nothing else changed for it: `coll()`, its database and its collections were untouched, and `companion` is a table inside `bridge_up`, never a collection.

**One token for both clients.** The phone app holds the same `BRIDGE_TOKEN`, which can write every table in every world, East Winds' pages and lines included. The function does not confine the second client to `companion`; a leak on its site exposes the whole bridge. A token per client, the phone app's allowed only `companion` in a `songs` world, is a later package (review of #116, note 4).

**The pocket read loosely.** FlowState takes from a Songbook pocket song only `id`, `title`, `lyric` and `lyricAt`. A fuller pocket (each song with `workDate, key, bpm, timeSignature, progressions, notes, modifiedAt`, its recording's metadata and a sketch list; the pocket with a top-level list of ids trashed on the Mac) is taken exactly as the lean one: `test/bridge/down.test.ts` applies both and compares the whole notebook.

**From another site.** The phone app lives on its own Netlify site and rewrites its same-origin `/bridge` to `https://flowstate-journal.netlify.app/.netlify/functions/bridge` (a proxy, status 200). The function reads only the bearer, the method, the query string and the body; it never reads the host, the path, `Origin`, `Referer` or a forwarded header, so a proxied call is answered as a same-origin one (`test/bridge/function.test.ts`). It sends no CORS headers, and needs none behind the rewrite.

## Sheets (Music Companion)

Music Companion's Sheets (whole books, their tunes, later their backing tracks) reach its phone app's sixth tab through the same function and token (Music Companion's `docs/briefs/S6.md`). Everything is in world `songbook`. The Mac is the hub: it writes `bridge_sheets` directly with its own Atlas user, as it writes `bridge_down`; the phone app only reads it, through the function; the function only reads it.

| | |
|---|---|
| Collection | `bridge_sheets`, the fifth entry of `COLLECTIONS`, by its whole name. The handler reaches it only through `sheetsRead()`, a view with `findOne` and `find` and nothing else (`bridge()` excludes it by type) |
| Written by | Music Companion's Mac only. Never the function, never FlowState |
| Worlds | A registered world of kind `songs`. Any other world, unknown or a novel, is `404` and `bridge_sheets` is not read |

**Documents** (the world first in every `_id`, so no world reads another's; ids from `sheetIds` in `src/bridge/protocol.ts`):

| `_id` | Holds |
|---|---|
| `songbook:index` | `{ world, stamp, sheets: [{ id, name, pages, hash, pageOffset? }], tunes: [{ id, rev }], trashed: [{ id, at }], blobs: [{ key, parts, bytes, type }], refused?, skipped? }` |
| `songbook:tune:<id>` | `{ world, id, rev, row }`, `row` the tune as it travels (Music Companion's `TuneRow`) |
| `songbook:blob:<key>:<part>` | `{ world, key, part, type, bytes, data }`, `data` binary, at most 1 MiB a part, `part` a number from 0 |

**Blob keys** (`SHEET_BLOB_KEY`): `page.<sheetId>.<n>` (one part, part `0`, `image/png`; `n` the PDF page, from 1 to 9999 with no leading zero, `0` refused) or `backing.<tuneId>.<16 hex>` (the first 16 lowercase hex characters of the track file's sha-256; parts `0` up to `SHEET_PARTS_MAX - 1`, that is 39, in order; the audio's type). A sheet or tune id inside a key is `[A-Za-z0-9_-]{1,64}`: the Mac's ULIDs and the phone's UUIDs, never a `.` or a `:`. Every key matches `ROW_ID`. Parts count from 0, pages from 1.

**Requests** (the bearer as every other: `401` without it and nothing read; `cache-control: no-store` on every answer):

| Request | Answer |
|---|---|
| `GET ?op=sheets&world=songbook&stamp=<s>` | `{ world, stamp, unchanged: true }` when the stamp is the index's; else the index document's fields without its `_id`. `stamp` absent or empty both mean no stamp. `404` before the Mac's first publish, for a document there whose `world` is another's, or for an index whose `stamp` is not a string matching `STAMP` (the phone is never handed a stamp it cannot send back). `400` for a bad world or a stamp that is not `STAMP`. An index whose JSON would pass 4 MiB (`SHEET_TUNES_REPLY_MAX_BYTES`) is `500` `{ error: "index too large" }`, never an oversized reply |
| `GET ?op=sheetTunes&world=songbook&ids=<a,b,...>` | `{ tunes: [{ id, rev, row }], more?, tooBig? }`, in the order asked. An unknown id is in none of the three. At most 50 ids (`SHEET_TUNES_MAX`); 51, an empty list or id, an id not `ROW_ID`, or the same id twice is `400`. The answer stays under 4 MiB: the tunes that fit, in order; `more` the ids still to ask for, in order; `tooBig` the ids whose tune alone is too big for any answer, never worth asking for again. `more` and `tooBig` are sent only when not empty |
| `GET ?op=sheetBlob&world=songbook&key=<key>&part=<n>` | the part's bytes, with `content-type` the stored type only when it is exactly one of `SHEET_BLOB_TYPES` (`image/png`, `audio/mp4`, `audio/aac`, `audio/mpeg`, `audio/wav`, `audio/aiff`), else `application/octet-stream` (`image/svg+xml` included); always `x-content-type-options: nosniff`, `content-security-policy: default-src 'none'; sandbox` and `content-disposition: attachment`. `404` when absent, empty, or when a stored `bytes` is present and is not the real length of `data`; `400` on a key that is not `SHEET_BLOB_KEY`, a part that is not a plain number from 0 to 39, or a page part other than 0 |

**The blob guard.** The function builds the blob's id itself, `<world>:blob:<key>:<part>`, from the checked key and part, so no key can spell `songbook:index` or `songbook:tune:<id>` (`index`, `tune:<id>` and anything with a `:` are refused with `400` before the database is reached). The document found must also say it is that blob part or it is `404`.

**What the Mac must write** (S6b), or the function does not serve it:

- Every document carries its echo fields: the index `world` and `stamp`; a tune `world`, `id` (its `_id` is `<world>:tune:<id>`), a numeric `rev` and an object `row`; a blob part `world`, `key`, `part` (a number) and `data` as binary, with `bytes` its exact length if `bytes` is written at all. A document missing one is `404` (a blob or the index) or left out (a tune).
- The index `stamp` matches `STAMP` (`[A-Za-z0-9._:-]{1,80}`).
- A blob's `type` is stored bare, one of `SHEET_BLOB_TYPES` exactly: a type with parameters (`audio/mp4; codecs=...`) falls back to plain bytes.
- The index stays under 4 MiB as JSON.

**What the phone app must do** (S7):

- Leave `stamp` out on its first `op=sheets` call (an empty `stamp=` is taken the same way), and send back exactly the stamp it was given after.
- Remove duplicate ids itself before `op=sheetTunes`, send at most 50, ask again for `more`, and never ask again for `tooBig`.
- Read a blob part as bytes and take its type from the index's `blobs` entry if the answer says `application/octet-stream`.

**Up: the `tunes` table.** In `OTHER_CLIENTS`, accepted only in a world of kind `songs` (`ONLY_IN_KIND`): in any other world it is acked `{ table: "tunes", id, rev, result: "refused", reason: "table" }` and nothing is written. Opaque to the function inside the envelope rules (id, `row.id` equals `id`, world, rev, 64 KiB a row, 200 a batch, the token), exactly as `companion`. Stored in `bridge_up` as `{ _id: "songbook:tunes:<id>", world, table: "tunes", id, rev, deleted, row, at }`, newest rev wins; the Mac merges it. Never in `bridge_sheets`.

- The `rev` of a `tunes` envelope is the phone's epoch milliseconds of that change, always growing for an id (the phone sends `max(now, last rev + 1)`), so a later change always wins in `bridge_up`.
- A `deleted` envelope on `tunes` is accepted by the function (the envelope rules allow one on every table), but the phone never sends one: trash travels as `trashedAt` in the row, and the Mac reads a tune's end only from there.
- FlowState never writes or reads it: its outbox and pre-send check go by `TRAVELS`, and a stray outbox row of `tunes` leaves unsent (`test/bridge/outbox.test.ts`).

Tests: `test/bridge/sheets.test.ts` (criteria `LS-S6a-1` to `LS-S6a-7`), against the fake driver.

### Backing tracks and later additions (Music Companion S6c, 2026-11-30)

Nothing in the function changed for these; they are what the Mac and the phone app now put in the documents above.

- **The index** also carries `sheetsTrashed`, `unnamed` and `tracksWritten`. `blobs` names page blobs, then backing tracks whose every part is there. `unnamed` and `tracksWritten` are the Mac's own bookkeeping; the function answers them with the rest and the phone ignores them.
- **A tune document** is `{ world, id, rev, row, sum }`: `sum` is the Mac's own hash of the row (the function answers `{ id, rev, row }` and never `sum`). The `rev` may run ahead of the Mac's tune rev: the Mac raises it when the row it would write changes without the tune's rev moving.
- **A track's parts** are `songbook:blob:backing.<tuneId>.<16 hex>:<part>`, written in order from 0, each at most 1 MiB, `type` one of `audio/mp4`, `audio/aac`, `audio/mpeg`, `audio/wav`, bare. The Mac never sends a track over 40 MiB and keeps at most 100 MiB of track parts in the collection at once, oldest attach first; a track waiting on that is named in the index's `skipped` under its key. The index names a track in `blobs` only once every part is there.
- **Tracks do not stay.** Once the phone's `tunes` row lists the key in `have`, the Mac drops it from `blobs` and removes its parts ten minutes later. The Mac removes only the track parts whose key its own `tracksWritten` names; any other document under `backing.` is left alone.
- **The `tunes` row** (opaque here) carries the track Mac to phone (`backing`, `backingAt` and the times `backingBpmAt`, `backingCountInBarsAt`, `backingNudgeMsAt`, `backingChorusesAt`), and phone to Mac `have`: every backing track key the phone holds the file of, for that tune, sent with every row (at most 50). A row whose `have` lacks a key the phone had makes the Mac send that track again. The Mac reads only the key and four fields of a row's `backing` (tempo, count-in, nudge, choruses), so a phone row can never attach, replace or remove a track. A phone never sends `backing.held`.
- **The phone app** takes a track's parts by key and part from 0 to `parts - 1` (from the index's `blobs` entry), puts them together, checks the length against `bytes`, then lists the key in `have` on the tune's next row, and keeps listing it on every row. A tune whose row says `backing.held` (`size` or `type`) keeps its track on the Mac; one whose key is in `skipped` is waiting.

The shapes are Music Companion's `docs/briefs/S6.md`.

## Setting it up (not run; Tommy's to do on the site and in Atlas)

1. On the site, for functions only: `BRIDGE_MONGODB_URI` and `BRIDGE_TOKEN` (`openssl rand -hex 32`).
2. Deploy as usual. Paste the token into Settings, World, on the phone.

**Whose Atlas user (Tommy, 2026-11-25): his existing all-databases user**, not a custom-role user. What follows from that:

- `BRIDGE_MONGODB_URI` on the site is a **full-access string**: it can read and write every database in the cluster, Novel Companion's and Music Companion's included. Treat it as such (functions scope only, never in the repo, never on the phone).
- The **only** thing keeping the function inside `flowstate_bridge` and its five collections is the function's own guard, `coll()` in `netlify/lib/bridge.ts`, and its tests (`test/bridge/function.test.ts`: any other database, any other collection name refused). Atlas will not stop it. **That guard must never be loosened**, and any change near it needs those tests to pass first.

The custom role below stays as the narrower option, if he ever wants Atlas itself to hold the line.

## A custom role for the one Atlas user (the narrower option; UNVERIFIED, not in use)

Atlas custom roles take privileges on a database and a named collection. The function needs only these, all in `flowstate_bridge`, and it never deletes (Music Companion removes a clip after pulling it, with its own user):

| Resource | Actions |
|---|---|
| `flowstate_bridge.bridge_worlds` | `FIND` |
| `flowstate_bridge.bridge_down` | `FIND` |
| `flowstate_bridge.bridge_up` | `FIND`, `INSERT`, `UPDATE` |
| `flowstate_bridge.bridge_clips` | `FIND`, `INSERT`, `UPDATE` |
| `flowstate_bridge.bridge_sheets` | `FIND` |

With the Atlas CLI (syntax from its documentation as I know it; not run, and not checked against this project's Atlas):

```
atlas customDbRoles create flowstateBridge \
  --privilege 'FIND@flowstate_bridge.bridge_worlds,FIND@flowstate_bridge.bridge_down' \
  --privilege 'FIND@flowstate_bridge.bridge_up,INSERT@flowstate_bridge.bridge_up,UPDATE@flowstate_bridge.bridge_up' \
  --privilege 'FIND@flowstate_bridge.bridge_clips,INSERT@flowstate_bridge.bridge_clips,UPDATE@flowstate_bridge.bridge_clips' \
  --privilege 'FIND@flowstate_bridge.bridge_sheets'
atlas dbusers create --username flowstate-bridge --password '<generated>' --role flowstateBridge
```

Or in the Atlas UI: Database Access, Custom Roles, Add New Custom Role, one Collection Actions row a line of the table above, then a database user with only that role.

The desktop apps' own Atlas users need read and write on `flowstate_bridge`'s collections besides their own database: each writes its registry rows and pockets (`bridge_worlds`, `bridge_down`) and reads `bridge_up`; Music Companion also reads and removes `bridge_clips`, and writes and removes `bridge_sheets`.

To check it once made (nothing here has been checked): with the function's string, a `find` on `novel_companion.characters` and an `insert` into `flowstate_bridge.bridge_worlds` must both fail with "not authorized", and an `insert` into `flowstate_bridge.bridge_up` must pass.

## Not verified

- The custom role above, and that Atlas accepts it as written; that the desktop apps' own users have been given `flowstate_bridge`.
- A real MongoDB: every test runs against `test/bridge/fake-mongo.ts`. For Sheets: the `{ _id: { $in } }` find, and a blob's `data` coming back from the real driver as a BSON `Binary` (read by its `buffer` and `position`; the fake keeps the driver's own `Binary` instances as they are). The duplicate key code (11000) on a guarded insert, the `$lt` guarded update and the driver's bundling on Netlify (`external_node_modules = ["mongodb"]`) are as documented, not run.
- The phone: a keepalive send as iOS hides the installed app (W0), and the function's request limit for clips.
