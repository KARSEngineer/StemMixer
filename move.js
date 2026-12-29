/* 믹스, 재생목록, 원래 키와 BPM을 다른 기기로 옮기는 파일. 소리는 들어 있지 않음.
   안드로이드 크롬은 .json을 공유하지 못해서 이름은 .txt */
import { MAX_TRACKS, KINDS } from "./names.js";
const FORMAT = 1;
export class MoveError extends Error {}

/* 비어 있는 것만 채움. 키는 음과 장단조를 한 덩어리로 봄 */
export function filled(own = {}, more = {}) {
  const { root, minor } = own.root === undefined ? more : own, bpm = own.bpm ?? more.bpm; return { ...root === undefined ? {} : { root }, ...root !== undefined && minor ? { minor } : {}, ...bpm ? { bpm } : {} };
}
/* 손으로 고쳤거나 깨진 파일이어도 앱이 이상해지지 않게, 아는 값만 범위 안에서 받음 */
const num = (v, lo, hi, or) => typeof v === "number" && v >= lo && v <= hi ? v : or, some = v => Array.isArray(v) ? v : [];
const track = (name, t) => ({ name, vol: t?.vol === null ? -Infinity : num(t?.vol, -Infinity, 12, 0), pan: num(t?.pan, -1, 1, 0), low: num(t?.low, -12, 12, 0), mid: num(t?.mid, -12, 12, 0), high: num(t?.high, -12, 12, 0), mute: t?.mute === true, solo: t?.solo === true }); // JSON에서는 -∞가 null이 됨
function mixOf(m, names) {
  const all = list => some(list).length === names.length ? names.map((n, i) => track(n, list[i])) : null, tracks = all(m?.tracks); if (!tracks) return undefined;
  const saved = some(m.saved).map(s => ({ name: String(s?.name ?? "").slice(0, 20), tracks: all(s?.tracks) })), custom = all(m.custom), whole = saved.every(s => s.name && s.tracks), known = m.id === "same" || m.id === "base" || m.id === "custom" && custom || Number.isInteger(m.id) && whole && saved[m.id];
  const { a, b } = m.loop ?? {}, looped = num(a, 0, 1e5, -1) >= 0 && num(b, 0, 1e5, -1) > a;
  return { tracks, id: known ? m.id : "custom", custom: known ? custom : tracks, saved: whole ? saved : [], loop: looped ? { on: m.loop.on === true, a, b } : { on: false, a: null, b: null }, key: Math.round(num(m.key, -12, 12, 0)), tempo: num(m.tempo, .5, 1.5, 1) };
}
export function songOf(s) {
  const names = some(s?.names).map(String), title = String(s?.title ?? "").trim(); if (!title || !names.length || names.length > MAX_TRACKS) return null;
  const { root, minor, bpm } = s.info ?? {}, key = Number.isInteger(root) && root >= 0 && root < 12 ? { root, minor: minor === true } : {};
  return { title, names, from: typeof s.from === "string" && s.from ? s.from : undefined, mix: mixOf(s.mix, names), info: filled({ ...key, bpm: num(bpm, 20, 400, undefined) }) };
}
export const baseOf = b => Object.fromEntries(Object.entries(b ?? {}).filter(([k, v]) => KINDS[k] && num(v, -48, 12, 0)));

/* 재생목록의 곡은 songs의 몇 번째인지로, 아직 안 불러온 폴더의 곡은 "@폴더/곡" 그대로 */
export function pack(songs, lists, base) {
  const at = new Map(songs.map((s, i) => [s.id ?? s.key, i]));
  return JSON.stringify({ app: "StemMixer", format: FORMAT, made: Date.now(), songs: songs.map(({ title, names, from, mix, info }) => ({ title, names, from, mix, info })), lists: lists.map(l => ({ name: l.name, items: l.items.map(k => at.get(k) ?? k) })), base });
}
export function unpack(text) {
  let d = null; try { d = JSON.parse(text); } catch { /* 아래에서 알림 */ }
  if (d?.app !== "StemMixer" || !Array.isArray(d.songs)) throw new MoveError("StemMixer에서 내보낸 파일이 아니에요.");
  if (d.format > FORMAT) throw new MoveError("더 새로운 버전에서 내보낸 파일이에요. 이 기기의 앱을 업데이트하고 다시 골라 주세요.");
  const songs = d.songs.map(songOf), lists = some(d.lists).filter(l => typeof l?.name === "string" && l.name.trim()).map(l => ({ name: l.name.trim().slice(0, 80), items: [...new Set(some(l.items))].filter(k => Number.isInteger(k) ? songs[k] : typeof k === "string" && k.length > 1 && k.startsWith("@")) }));
  return { made: num(d.made, 0, 1e14, 0), songs, lists, base: baseOf(d.base) };
}

/* 옮겨 온 것과 이 기기의 곡을 짝지음: 트랙 이름이 같고, 제목이나 폴더 자리가 같은 것. 같은 제목이 여럿이면 폴더가 더 비슷한 것부터
   → Map(moved의 곡 → have의 곡) */
const near = (a = "", b = "") => { if (a && a === b) return 1e3; const x = a.split("/").reverse(), y = b.split("/").reverse(); let n = 0; while (n < x.length && x[n] && x[n] === y[n]) n++; return n; };
export function pair(moved, have) {
  const same = (m, s) => m.names.join("\n") === s.names.join("\n") && (m.title === s.title || !!m.from && m.from === s.from), all = [], out = new Map(), used = new Set();
  for (const m of moved) if (m) for (const s of have) if (same(m, s)) all.push([m, s, near(m.from, s.from)]);
  for (const [m, s] of all.sort((a, b) => b[2] - a[2])) if (!out.has(m) && !used.has(s)) { out.set(m, s); used.add(s); }
  return out;
}
/* 옮겨 온 설정을 곡에 붙임. 이름 붙여 저장한 믹스는 이 기기의 것도 남김 */
export function wear(s, moved, seconds) {
  if (moved.mix) {
    const mix = structuredClone(moved.mix), mine = s.mix?.saved ?? []; mix.saved.push(...mine.filter(m => !mix.saved.some(x => x.name === m.name))); if (mix.loop.b > seconds) mix.loop = { on: false, a: null, b: null }; s.mix = mix;
  }
  s.title = moved.title; s.info = filled(moved.info, s.info);
}
