/* 곡 목록과 곡마다의 설정(IndexedDB), 파일 가져오기 */
import { CHUNK } from "./worklet.js";
import { RATE } from "./player.js";
import { MAX_TRACKS, isZip, songsIn } from "./names.js";
import { filesInZip } from "./zip.js";

export const BUCKET = 4096; // 파형 한 칸의 프레임 수
const BATCH = 16;

const db = new Promise((yes, no) => { const r = indexedDB.open("stemmixer", 1); r.onupgradeneeded = () => r.result.createObjectStore("songs", { keyPath: "id" }); r.onsuccess = () => yes(r.result); r.onerror = () => no(r.error); });
const on = async (mode, use) => { const t = (await db).transaction("songs", mode), r = use(t.objectStore("songs")); return new Promise((yes, no) => { t.oncomplete = () => yes(r.result); t.onabort = t.onerror = () => no(t.error); }); };
export const allSongs = () => on("readonly", s => s.getAll());
export const saveSong = song => on("readwrite", s => s.put(song));
export const dropSong = id => on("readwrite", s => s.delete(id));

export class ImportError extends Error {}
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

/* 한 트랙씩 풀어서 바로 저장하므로 메모리에는 한 트랙만 올라감 */
export async function bring(store, { title, tracks, from }, step = () => {}) {
  for (const { file } of tracks) if (file.open) file.file = await file.open();
  if (tracks.length > MAX_TRACKS) throw new ImportError(`트랙이 ${tracks.length}개예요. ${MAX_TRACKS}개까지 열 수 있어요.`);
  const id = crypto.randomUUID(), decoder = new OfflineAudioContext(2, 1, RATE), peaks = []; let frames = 0;
  await store.call("create", { song: id, tracks: tracks.length });
  try {
    for (const [t, { name, file }] of tracks.entries()) {
      step(t, tracks.length);
      const bytes = file.bytes ? await file.bytes() : await file.file.arrayBuffer(); let audio;
      try { audio = await decoder.decodeAudioData(bytes); } catch { throw new ImportError(`'${name}' 파일을 읽을 수 없어요. 이 기기가 모르는 형식이거나 손상된 파일이에요.`); }
      frames = Math.max(frames, audio.length); peaks.push(await write(store, t, audio));
    }
    const bytes = await store.call("finish");
    const song = { id, title, names: tracks.map(t => t.name), frames, peaks, bytes, source: sourceOf(tracks), from, added: Date.now() };
    await saveSong(song); return song;
  } catch (e) {
    await store.call("abort").catch(() => {}); await store.call("remove", { song: id }).catch(() => {});
    throw e.name === "QuotaExceededError" ? new ImportError(FULL) : e;
  }
}

async function write(store, track, audio) {
  const L = audio.getChannelData(0), R = audio.numberOfChannels > 1 ? audio.getChannelData(1) : L, n = audio.length, peaks = new Uint8Array(Math.ceil(n / BUCKET));
  const pcm = x => { const v = Math.round(x * 32768); return v > 32767 ? 32767 : v < -32768 ? -32768 : v; };
  for (let first = 0; first * CHUNK < n; first += BATCH) {
    const from = first * CHUNK, count = Math.min(BATCH, Math.ceil((n - from) / CHUNK)), data = new Int16Array(count * CHUNK * 2), to = Math.min(n, from + count * CHUNK);
    for (let i = from, o = 0; i < to; i++) { data[o++] = pcm(L[i]); data[o++] = pcm(R[i]); }
    await store.call("write", { track, first, data: data.buffer }, [data.buffer]);
  }
  for (let b = 0; b < peaks.length; b++) {
    let sum = 0; const from = b * BUCKET, to = Math.min(n, from + BUCKET);
    for (let i = from; i < to; i += 4) sum += L[i] * L[i] + R[i] * R[i];
    peaks[b] = Math.min(255, Math.round(Math.sqrt(sum / ((to - from) / 4 * 2)) * 512));
  }
  return peaks;
}
