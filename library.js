/* 곡 목록과 곡마다의 설정(IndexedDB), 파일 가져오기 */
import { BUCKET, CHUNK } from "./worklet.js";
import { RATE } from "./player.js";
import { SEAM, cut } from "./mp3.js";
import { MAX_TRACKS, isZip, songsIn } from "./names.js";
import { filesInZip } from "./zip.js";
import { filled, tagged } from "./tags.js";

export { BUCKET };
const BATCH = 60;   // 한 번에 넘겨서 쓰는 덩어리 수(20초쯤)
const TOGETHER = 3; // 함께 푸는 조각 수. 넷부터는 거의 빨라지지 않고 메모리만 더 씀

const db = new Promise((yes, no) => { const r = indexedDB.open("stemmixer", 1); r.onupgradeneeded = () => r.result.createObjectStore("songs", { keyPath: "id" }); r.onsuccess = () => yes(r.result); r.onerror = () => no(r.error); });
const on = async (mode, use) => { const t = (await db).transaction("songs", mode), r = use(t.objectStore("songs")); return new Promise((yes, no) => { t.oncomplete = () => yes(r.result); t.onabort = t.onerror = () => no(t.error); }); };
export const allSongs = () => on("readonly", s => s.getAll());
export const saveSong = song => on("readwrite", s => s.put(song));
export const dropSong = id => on("readwrite", s => s.delete(id));

export class ImportError extends Error {}
class Unreadable extends Error {}
export const FULL = "저장 공간이 모자라요. 안 쓰는 곡을 지운 뒤 다시 열어 주세요.";

/* 고른 파일 → 곡 묶음. ZIP은 곡 하나로도, 여러 곡으로도 봄 */
export async function plan(files) {
  for (const f of files) if (f.open && isZip(f.path)) f.file ??= await f.open();
  const zips = files.filter(f => isZip(f.path)), rest = files.filter(f => !isZip(f.path));
  const songs = songsIn(rest);
  for (const z of zips) songs.push(...songsIn(await filesInZip(z.file), z.path.split("/").at(-1).replace(/\.zip$/i, "")));
  if (!songs.length) throw new ImportError("열 수 있는 음원 파일이 없어요. MP3, WAV, FLAC, M4A나 이런 파일이 든 ZIP을 골라 주세요.");
  return songs;
}

/* 같은 파일을 다시 연 것인지 알아보는 표시 */
export const sourceOf = tracks => tracks.map(({ file }) => file.mark ?? (file.file ? `${file.file.size}.${file.file.lastModified}` : "")).join("|");

/* 한 트랙씩 풀어서 바로 저장하므로 메모리에는 한 트랙(MP3는 몇 조각)만 올라감. step에는 얼마나 됐는지(0~1)를 알림 */
export async function bring(store, { title, tracks, from }, step = () => {}) {
  for (const { file } of tracks) if (file.open) file.file = await file.open();
  if (tracks.length > MAX_TRACKS) throw new ImportError(`트랙이 ${tracks.length}개예요. ${MAX_TRACKS}개까지 열 수 있어요.`);
  const id = crypto.randomUUID(), decoder = new OfflineAudioContext(2, 1, RATE), peaks = []; let frames = 0, info = {};
  await store.call("create", { song: id, tracks: tracks.length });
  try {
    for (const [t, { name, file }] of tracks.entries()) {
      const say = part => step((t + part) / tracks.length); say(0);
      const bytes = file.bytes ? await file.bytes() : await file.file.arrayBuffer(); let done; info = filled(info, tagged(new Uint8Array(bytes)));
      try { done = await inPieces(store, decoder, t, bytes, say) ?? await whole(store, decoder, t, bytes, say); }
      catch (e) { throw e instanceof Unreadable ? new ImportError(`'${name}' 파일을 읽을 수 없어요. 이 기기가 모르는 형식이거나 손상된 파일이에요.`) : e; }
      frames = Math.max(frames, done.frames); peaks.push(done.peaks);
    }
    const bytes = await store.call("finish");
    const song = { id, title, names: tracks.map(t => t.name), frames, peaks, bytes, source: sourceOf(tracks), from, info, added: Date.now() };
    await saveSong(song); return song;
  } catch (e) {
    await store.call("abort").catch(() => {}); await store.call("remove", { song: id }).catch(() => {});
    throw e.name === "QuotaExceededError" ? new ImportError(FULL) : e;
  }
}

const decode = (decoder, bytes) => decoder.decodeAudioData(bytes).catch(() => { throw new Unreadable(); });
const sides = audio => audio.numberOfChannels > 1 ? [audio.getChannelData(0), audio.getChannelData(1)] : [audio.getChannelData(0)];
/* 푼 소리의 [from, to)를 first번째 덩어리부터 씀 */
async function put(store, track, first, from, to, both, peaks) {
  const [L, R] = both.map(x => x.slice(from, to)); peaks.set(await store.call("write", { track, first, L, R }, R ? [L.buffer, R.buffer] : [L.buffer]), first * CHUNK / BUCKET);
}

async function whole(store, decoder, track, bytes, say) {
  const audio = await decode(decoder, bytes), n = audio.length, both = sides(audio), peaks = new Uint8Array(Math.ceil(n / BUCKET));
  for (let first = 0; first * CHUNK < n; first += BATCH) { say(first * CHUNK / n); await put(store, track, first, first * CHUNK, Math.min(n, (first + BATCH) * CHUNK), both, peaks); }
  return { frames: n, peaks };
}

/* MP3를 잘라서 풂. 자를 수 없거나 이음매가 맞지 않으면(브라우저마다 푸는 방법이 달라서) null. 그때는 통째로 */
async function inPieces(store, decoder, track, bytes, say) {
  const file = new Uint8Array(bytes), plan = cut(file, RATE); if (!plan) return null;
  const { length, pieces } = plan, peaks = new Uint8Array(Math.ceil(length / BUCKET)), heads = [], tails = [], left = [...pieces.entries()]; let done = 0, wrong = null, same = true;
  const meet = k => { const a = tails[k], b = heads[k + 1]; if (a && b && a.some((v, i) => Math.abs(v - b[i]) > .002)) same = false; };
  const run = async () => {
    while (left.length && same && !wrong) try {
      const [k, p] = left.shift(), audio = await decode(decoder, bytes.slice(p.from, p.to)), end = p.at + p.count; if (Math.abs(audio.length - p.long) > 2) { same = false; break; }
      const both = sides(audio); heads[k] = both[0].slice(p.at, p.at + SEAM); tails[k] = both[0].slice(end, end + SEAM); meet(k - 1); meet(k); if (!same) break;
      await put(store, track, p.first, p.at, end, both, peaks); say(++done / pieces.length);
    } catch (e) { if (e instanceof Unreadable) same = false; else wrong ??= e; }
  };
  await Promise.all(Array.from({ length: TOGETHER }, run)); if (wrong) throw wrong;
  return same ? { frames: length, peaks } : null;
}
