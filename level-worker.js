/* 저장해 둔 소리를 읽어서 크기를 재고(곡마다 한 번, 잰 값은 따로 저장) 지금 믹스의 최고점을 찾음. 재생과 다른 작업 스레드 */
import { CHUNK } from "./worklet.js";
import { MEASURED, measure, scan } from "./level.js";

const db = new Promise((yes, no) => { const r = indexedDB.open("stemmixer-levels", 1); r.onupgradeneeded = () => r.result.createObjectStore("levels"); r.onsuccess = () => yes(r.result); r.onerror = () => no(r.error); });
const on = async (mode, use) => { const t = (await db).transaction("levels", mode), r = use(t.objectStore("levels")); return new Promise((yes, no) => { t.oncomplete = () => yes(r?.result); t.onabort = t.onerror = () => no(t.error); }); };

async function reader({ id, tracks }) {
  const songs = await (await navigator.storage.getDirectory()).getDirectoryHandle("songs"), file = await (await songs.getFileHandle(`${id}.pcm`)).getFile(), part = CHUNK * 4 * tracks;
  return async (first, count) => { const bytes = await file.slice(first * part, (first + count) * part).arrayBuffer(); if (bytes.byteLength === count * part) return new Int16Array(bytes); const all = new Int16Array(count * part / 2); all.set(new Int16Array(bytes, 0, bytes.byteLength >> 1)); return all; }; // 끝이 짧으면 조용한 소리로 채움
}
let last = 0;
const ops = {
  /* only: 이미 재 둔 것만 */
  async measure({ id, tracks, frames, only }) {
    const kept = await on("readonly", s => s.get(id)).catch(() => null); if (kept?.v === MEASURED && kept.tracks === tracks) return kept; if (only) return null;
    const level = await measure({ tracks, frames }, await reader({ id, tracks })); await on("readwrite", s => { s.put(level, id); }).catch(() => {}); return level;
  },
  async scan(m) { const mine = last = m.turn; return scan(m, await reader(m), () => last === mine); },
  /* 목록에서 없어진 곡의 값을 지우고, 재 둔 곡을 알려 줌 */
  async keep({ ids }) { const all = await on("readonly", s => s.getAllKeys()), old = all.filter(id => !ids.includes(id)); if (old.length) await on("readwrite", s => { old.forEach(id => s.delete(id)); }); return all.filter(id => ids.includes(id)); },
};
onmessage = ({ data: m }) => ops[m.op](m).then(value => postMessage({ turn: m.turn, value }), e => postMessage({ turn: m.turn, error: `${e.name}: ${e.message}` }));
