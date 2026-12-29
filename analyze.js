/* 소리에서 원래 키와 BPM을 알아냄. StemSplitter의 core/analysis.py에서 옮겨 와서, 진짜 곡 20개로 다듬음(2026-12-29).
   템포: 소리가 커지는 순간들 → 8초 창마다 자기상관 → 40~240 BPM 가운데 가장 그럴듯한 길(비터비) → 구간 → 두 배·절반으로 오가는 것을 하나로
   키: 0.1초마다 음 이름 12개의 세기 → 12초 창마다 24개 키와 견줌 → 비터비(5도 옆 키로는 어렵게 바꿈) → 구간
   근거가 약한 구간은 값이 없음(불명확) */
import { partOf, keepsKey } from "./names.js";

export const FOUND = 1; // 방법을 바꾸면 올림. 옛 결과는 다시 분석함
const RATE = 48000, BLOCK = 16384 * 16;
const ONSET = { size: 2048, hop: 480, bins: 470 }, FPS = 100, WIN = 800, STEP = 100, TOP = 302; // 8초 창을 1초마다
const GRID = Float64Array.from({ length: 401 }, (_, i) => 40 + i / 2), PRIOR = GRID.map(b => Math.exp(-.5 * Math.log2(b / 120) ** 2)), BEAT = .12;
const CHROMA = { size: 16384, hop: 4800 }, LOW = 55, HIGH = 2000, KEY = .5, KWIN = 120, KSTEP = 30; // 12초 창을 3초마다
/* 키마다 음 이름의 세기(Temperley가 Kostka-Payne 악보에서 셈). StemSplitter의 Krumhansl-Kessler는 5도 위 키를 고르는 일이 있음 */
const MAJOR = [.748, .060, .488, .082, .670, .460, .096, .715, .104, .366, .057, .400], MINOR = [.712, .084, .474, .618, .049, .460, .105, .747, .404, .067, .133, .330];

const most = a => { let k = 0; for (let i = 1; i < a.length; i++) if (a[i] > a[k]) k = i; return k; };
const hann = n => Float64Array.from({ length: n }, (_, i) => .5 - .5 * Math.cos(2 * Math.PI * i / (n - 1)));
const median = list => { const s = [...list].sort((a, b) => a - b), m = s.length >> 1; return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2; };

/* ---- 주파수로 나누기 ---- */
function fft(n) {
  const cos = new Float64Array(n / 2), sin = new Float64Array(n / 2), swap = new Uint32Array(n), bits = Math.log2(n);
  for (let i = 0; i < n / 2; i++) { cos[i] = Math.cos(2 * Math.PI * i / n); sin[i] = -Math.sin(2 * Math.PI * i / n); }
  for (let i = 0; i < n; i++) swap[i] = swap[i >> 1] >> 1 | (i & 1) << bits - 1;
  return (re, im) => {
    for (let i = 0; i < n; i++) { const j = swap[i]; if (j > i) { let t = re[i]; re[i] = re[j]; re[j] = t; t = im[i]; im[i] = im[j]; im[j] = t; } }
    for (let half = 1, step = n / 2; half < n; half *= 2, step /= 2) for (let from = 0; from < n; from += half * 2) for (let a = from, w = 0; a < from + half; a++, w += step) {
      const b = a + half, c = cos[w], s = sin[w], x = re[b] * c - im[b] * s, y = re[b] * s + im[b] * c; re[b] = re[a] - x; im[b] = im[a] - y; re[a] += x; im[a] += y;
    }
  };
}
/* 틀마다 세기를 넘김(use). 실수 틀 둘을 복소수 하나로 묶어서 한 번에 풂 */
async function spectra(read, total, { size, hop }, bins, use) {
  const count = total < size ? 1 : 1 + Math.floor((total - size) / hop), win = hann(size), run = fft(size), re = new Float64Array(size), im = new Float64Array(size), one = new Float32Array(bins), two = new Float32Array(bins), per = Math.max(2, Math.floor((BLOCK - size) / hop) & ~1);
  for (let at = 0; at < count; at += per) {
    const last = Math.min(count, at + per), x = await read(at * hop, (last - at - 1) * hop + size);
    for (let f = at; f < last; f += 2) {
      const a = (f - at) * hop, b = f + 1 < last ? a + hop : -1; for (let i = 0; i < size; i++) { re[i] = x[a + i] * win[i]; im[i] = b < 0 ? 0 : x[b + i] * win[i]; } run(re, im);
      for (let k = 0; k < bins; k++) { const m = size - k & size - 1, p = re[k], q = im[k], r = re[m], s = im[m]; one[k] = Math.sqrt((p + r) ** 2 + (q - s) ** 2) / 2; two[k] = Math.sqrt((q + s) ** 2 + (r - p) ** 2) / 2; }
      use(one, f); if (b >= 0) use(two, f + 1);
    }
  }
  return count;
}

/* ---- 구간 나누기 ---- */
/* 점수가 가장 높은 길. 상태를 바꾸면 cost(앞, 뒤)를 냄 */
function walk(scores, cost) {
  const back = []; let acc = scores[0];
  for (const s of scores.slice(1)) { const from = s.map((_, i) => { let k = i; for (let j = 0; j < s.length; j++) if (acc[j] - cost(j, i) > acc[k] - cost(k, i)) k = j; return k; }); acc = s.map((v, i) => v + acc[from[i]] - cost(from[i], i)); back.push(from); }
  const out = [most(acc)]; for (const from of back.reverse()) out.unshift(from[out[0]]); return Int32Array.from(out);
}
/* 위와 같지만 상태가 많을 때: 바꾸는 값이 모두 같고, near칸 안에서 움직이는 것은 그대로로 봄 */
function path(scores, cost, near) {
  const n = scores[0].length, back = []; let acc = Float64Array.from(scores[0]);
  for (let t = 1; t < scores.length; t++) {
    const best = most(acc), jump = acc[best] - cost, from = new Int32Array(n), next = new Float64Array(n);
    for (let i = 0; i < n; i++) { let k = Math.max(0, i - near); for (let j = k + 1; j <= Math.min(n - 1, i + near); j++) if (acc[j] > acc[k]) k = j; const go = jump > acc[k]; from[i] = go ? best : k; next[i] = (go ? jump : acc[k]) + scores[t][i]; }
    back.push(from); acc = next;
  }
  const out = new Int32Array(scores.length); out[out.length - 1] = most(acc); for (let t = back.length; t > 0; t--) out[t - 1] = back[t - 1][out[t]]; return out;
}
/* 이어진 같은 상태끼리 [시작, 끝, 상태] */
function runs(line, near = 0) {
  const out = []; let from = 0; for (let i = 1; i <= line.length; i++) if (i === line.length || Math.abs(line[i] - line[from]) > near) { out.push([from, i, Math.floor(median(line.subarray(from, i)))]); from = i; } return out;
}
/* 너무 짧은 것은 옆에 붙임 */
function merged(list, least, same) {
  for (let i; list.length > 1 && (i = list.findIndex(([a, b]) => b - a < least)) >= 0;) {
    const [from, to, what] = list[i], l = list[i - 1], r = list[i + 1], like = x => !!x && same(x[2], what), into = !l ? r : !r ? l : like(l) !== like(r) ? like(l) ? l : r : l[1] - l[0] >= r[1] - r[0] ? l : r;
    into[0] = Math.min(into[0], from); into[1] = Math.max(into[1], to); list.splice(i, 1);
  }
  const out = [list[0]]; for (const r of list.slice(1)) same(out.at(-1)[2], r[2]) ? out.at(-1)[1] = r[1] : out.push(r); return out;
}
const windows = (count, win, step) => count <= win ? [0] : Array.from({ length: Math.floor((count - win) / step) + 1 }, (_, i) => i * step);
/* 구간의 시작 시각. 창의 시작이 아니라 가운데 */
const edges = (list, starts, win, step, fps, seconds) => list.map(([a, b]) => ({ start: a ? Math.round((starts[a] + win / 2 - step / 2) / fps * 100) / 100 : 0, end: b < starts.length ? Math.round((starts[b] + win / 2 - step / 2) / fps * 100) / 100 : seconds }));
const sure = (sections, seconds) => sections.reduce((n, s) => n + s.sure * (s.end - s.start), 0) / seconds;

/* ---- 템포 ---- */
const spot = (ac, lag) => { const i = Math.floor(lag); return i >= ac.length - 1 ? i === lag && i < ac.length ? ac[i] : 0 : ac[i] + (ac[i + 1] - ac[i]) * (lag - i); };
const liking = ac => GRID.map((b, i) => Math.max(0, spot(ac, 60 * FPS / b) + .5 * spot(ac, 120 * FPS / b)) * PRIOR[i]);
function finer(ac, bpm) {
  const beat = 60 * FPS / bpm, beats = [4, 2, 1].find(n => beat * n + 3 < ac.length - 1) ?? 1, lag = beat * beats, lo = Math.max(1, Math.floor(lag * .94) - 1), hi = Math.min(ac.length - 2, Math.floor(lag * 1.06) + 2); if (hi <= lo) return bpm;
  const i = lo + most(ac.subarray(lo, hi)), a = ac[i - 1], b = ac[i], c = ac[i + 1], bend = a - 2 * b + c, out = 60 * FPS * beats / (i + (Math.abs(bend) > 1e-12 ? Math.max(-.5, Math.min(.5, .5 * (a - c) / bend)) : 0)); return Math.abs(out - bpm) / bpm < .04 ? out : bpm;
}
/* → env: 소리가 커지는 순간들(1초에 100개), snare: 스네어의 몸통 소리가 나는 대역만 */
export async function onsets(read, total) {
  const flux = [], snare = []; let before = null, last = null;
  await spectra(read, total, ONSET, ONSET.bins, mag => { const now = new Float64Array(ONSET.bins); let sum = 0; for (let k = 1; k < ONSET.bins; k++) { now[k] = Math.log1p(100 * mag[k]); if (before && now[k] > before[k]) sum += now[k] - before[k]; } flux.push(sum); before = now;
    const low = Array.from(mag.subarray(7, 22), Math.sqrt); snare.push(last ? low.reduce((n, v, i) => n + Math.max(0, v - last[i]), 0) : 0); last = low;
  });
  const n = flux.length, sums = new Float64Array(n + 1), env = new Float64Array(n); for (let i = 0; i < n; i++) sums[i + 1] = sums[i] + flux[i]; let top = 0;
  for (let i = 0; i < n; i++) { env[i] = Math.max(0, flux[i] - (sums[Math.min(n, i + 50)] - sums[Math.max(0, i - 50)]) / 100); if (env[i] > top) top = env[i]; } return { env: top > 0 ? env.map(v => v / top) : env, snare };
}
/* 두 배, 절반, 3/2, 4/3로 본 구간은 같은 빠르기를 다르게 센 것. 곡에서 가장 오래 나온 쪽으로 모음. 상관없는 빠르기가 30초도 안 되면 불명확 */
const TURNS = [[2, .6], [1 / 2, .6], [3 / 2, .2], [2 / 3, .2], [4 / 3, .2], [3 / 4, .2], [3, 0], [1 / 3, 0]], like = (a, b, by) => Math.abs(a / b - 1) < by;
function gathered(sections, snare) {
  const clear = sections.filter(s => s.bpm), long = s => s.end - s.start; if (!clear.length) return sections;
  const worth = b => clear.reduce((n, s) => n + long(s) * (like(s.bpm, b, .02) ? 1 : TURNS.find(([t]) => like(s.bpm, b * t, .015))?.[1] ?? 0), 0), base = clear.reduce((a, s) => worth(s.bpm) > worth(a.bpm) ? s : a).bpm, out = [];
  for (const s of sections) {
    const turn = s.bpm && !like(s.bpm, base, .02) ? TURNS.find(([t]) => like(s.bpm, base * t, .015)) : null, now = { ...s }, last = out.at(-1); if (turn) now.bpm = s.bpm / turn[0]; else if (s.bpm && !like(s.bpm, base, .02) && long(s) < 30) delete now.bpm;
    if (last && (last.bpm && now.bpm ? like(last.bpm, now.bpm, .02) : last.bpm === now.bpm)) { if (long(now) > last.long) { last.bpm = now.bpm; last.long = long(now); } last.end = now.end; last.sure = Math.max(last.sure, now.sure); } else out.push({ ...now, long: long(now) });
  }
  /* 120이 넘으면 스네어로 확인: 스네어가 2박이 아니라 4박마다 돌아오면 절반이 진짜 박(느린 곡의 8분음표를 센 것) */
  if (snare) for (const s of out) if (s.bpm >= 120 && !s.half) { const same = out.filter(x => x.bpm && like(x.bpm, s.bpm, .02)); if (sparse(snare, same)) for (const x of same) { x.half = true; x.bpm /= 2; } }
  return out.map(({ long, half, bpm, ...s }) => ({ ...s, ...bpm ? { bpm: Math.round(bpm * 100) / 100 } : {} }));
}
function sparse(snare, sections) {
  let two = 0, four = 0, all = 0; const size = 1600;
  for (const { start, end, bpm } of sections) for (let s = Math.round(start * FPS); s + size <= Math.min(snare.length, end * FPS); s += 400) {
    const x = snare.slice(s, s + size), mean = x.reduce((a, b) => a + b) / size; let power = 0; for (let i = 0; i < size; i++) { x[i] -= mean; power += x[i] ** 2; } if (power < 1e-6) continue;
    const again = beats => { let best = -1; const lag = Math.round(60 * FPS / bpm * beats); for (let l = lag - 2; l <= lag + 2; l++) { let v = 0; for (let i = l; i < size; i++) v += x[i] * x[i - l]; best = Math.max(best, v / power * size / (size - l)); } return best; }, w = Math.sqrt(power); two += w * again(2); four += w * again(4); all += w;
  }
  return all > 0 && (four - two) / all > .06;
}
export function tempoFrom({ env, snare }, seconds, drums = true) {
  const n = env.length; if (n < 200 || !env.some(v => v > 0)) return { sections: [{ start: 0, end: seconds, sure: 0 }], sure: 0 };
  const starts = windows(n, WIN, STEP), win = Math.min(WIN, n), shape = hann(win), acs = starts.map(s => {
    const x = env.slice(s, s + win), mean = x.reduce((a, b) => a + b) / win, ac = new Float64Array(Math.min(TOP, win - 1) + 1); for (let i = 0; i < win; i++) x[i] = (x[i] - mean) * shape[i];
    for (let l = 0; l < ac.length; l++) { let v = 0; for (let i = l; i < win; i++) v += x[i] * x[i - l]; ac[l] = v; } const all = ac[0]; return all > 1e-12 ? ac.map(v => v / all) : ac.fill(0);
  });
  const scores = acs.map(ac => { const s = liking(ac), high = s[most(s)]; return s.map(v => Math.log(v / (high + 1e-12) + 1e-3)); }), line = path(scores, 4, 4);
  const list = merged(runs(line, 4), 12, (a, b) => Math.abs(GRID[a] - GRID[b]) <= 3), at = edges(list, starts, WIN, STEP, FPS, seconds);
  const sections = list.map(([a, b], i) => {
    const ac = new Float64Array(acs[0].length); for (const x of acs.slice(a, b)) for (let l = 0; l < ac.length; l++) ac[l] += x[l] / (b - a);
    const mid = median(Array.from(line.subarray(a, b), k => GRID[k])); let coarse = GRID[most(liking(ac))]; if (Math.abs(Math.log2(coarse / mid)) > .3) coarse = mid; // 두 배, 절반은 길에서 정한 쪽으로
    const bpm = finer(ac, coarse), good = spot(ac, 60 * FPS / bpm); return { ...at[i], sure: good, ...good >= BEAT ? { bpm: Math.round(bpm * 100) / 100 } : {} };
  });
  return { sections: gathered(sections, drums && snare), sure: sure(sections, seconds) };
}

/* ---- 키 ---- */
const unit = v => { const mean = v.reduce((a, b) => a + b) / 12, x = Array.from(v, a => a - mean), size = Math.hypot(...x) + 1e-12; return x.map(a => a / size); };
const PROFILES = [MAJOR, MINOR].flatMap(p => Array.from({ length: 12 }, (_, k) => unit(p.map((_, i) => p[(i - k + 12) % 12]))));
/* 나란한조(C와 Am)는 0, 5도 옆은 1 */
const home = k => k < 12 ? k : (k - 9) % 12, apart = (a, b) => { const d = (home(a) - home(b) + 12) * 7 % 12; return Math.min(d, 12 - d); };
const fits = c => { const x = unit(c); return PROFILES.map(p => p.reduce((n, v, i) => n + v * x[i], 0)); };
export async function chroma(read, total) {
  const wide = RATE / CHROMA.size, lo = Math.ceil(LOW / wide), hi = Math.ceil(HIGH / wide), found = []; let top = 0, re = 0, im = 0;
  await spectra(read, total, CHROMA, hi + 1, mag => {
    const notes = [], sizes = []; for (let k = lo; k < hi; k++) if (mag[k] > mag[k - 1] && mag[k] >= mag[k + 1]) {
      const a = Math.log(mag[k - 1] + 1e-9), b = Math.log(mag[k] + 1e-9), c = Math.log(mag[k + 1] + 1e-9), bend = a - 2 * b + c, off = Math.abs(bend) > 1e-9 ? Math.max(-.5, Math.min(.5, .5 * (a - c) / bend)) : 0, note = 69 + 12 * Math.log2((k + off) * wide / 440), turn = 2 * Math.PI * note;
      notes.push(note); sizes.push(mag[k]); if (mag[k] > top) top = mag[k]; re += mag[k] * Math.cos(turn); im += mag[k] * Math.sin(turn);
    }
    found.push([Float64Array.from(notes), Float64Array.from(sizes)]);
  });
  const tuning = Math.atan2(im, re) / (2 * Math.PI); return found.map(([notes, sizes]) => { const c = new Float64Array(12); notes.forEach((v, i) => { const m = v - tuning, r = Math.round(m); c[(r % 12 + 12) % 12] += Math.log1p(1000 * sizes[i] / top) * Math.cos(Math.PI * (m - r)) ** 2; }); return c; });
}
export function keyFrom(chroma, seconds) {
  const count = chroma.length, add = (a, b) => { const c = new Float64Array(12); for (let f = a; f < b; f++) for (let i = 0; i < 12; i++) c[i] += chroma[f][i]; return c; }, starts = windows(count, KWIN, KSTEP), win = Math.min(KWIN, count), sums = starts.map(s => add(s, s + win)), loud = sums.map(c => c.reduce((a, b) => a + b)), most_ = Math.max(...loud); if (!(most_ > 0)) return { sections: [{ start: 0, end: seconds, sure: 0 }], sure: 0 };
  const line = walk(sums.map((c, i) => fits(c).map(v => loud[i] < 1e-3 * most_ ? 0 : v * 4)), (a, b) => a === b ? 0 : apart(a, b) < 2 ? 6 : 3), list = merged(runs(line), 5, (a, b) => home(a) === home(b)), at = edges(list, starts, KWIN, KSTEP, 10, seconds), out = [];
  list.forEach(([a, b, what], i) => {
    const f = fits(add(starts[a], starts[b - 1] + win)).map((v, k) => home(k) === home(what) ? v : -1), k = most(f), s = { ...at[i], sure: f[k], ...f[k] >= KEY ? { root: k % 12, minor: k > 11 } : {} }, last = out.at(-1);
    if (last && last.root === s.root && last.minor === s.minor) { last.end = s.end; last.sure = Math.max(last.sure, s.sure); } else out.push(s);
  });
  return { sections: out, sure: sure(out, seconds) };
}

/* ---- 어느 트랙으로 알아낼지 ---- */
const has = (name, words) => name.toLowerCase().split(/\P{L}+/u).some(w => words.includes(w)), CLICK = ["클릭", "메트로놈", "click", "metronome"], TALK = ["가이드", "큐", "guide", "guides", "cue", "cues", "count", "talkback"];
/* powers: 트랙마다의 세기. 거의 조용한 트랙(전체보다 35dB 넘게 작음)은 안 씀 → 볼 순서대로 [트랙 번호들] */
export function choices(names, powers) {
  const all = powers.reduce((a, b) => a + b, 0), kinds = names.map(n => has(n, CLICK) ? "click" : has(n, TALK) ? "talk" : keepsKey(n) ? "drums" : partOf(n)), pick = test => kinds.flatMap((k, i) => powers[i] > 0 && powers[i] >= all * 10 ** -3.5 && test(k) ? [i] : []);
  const every = pick(() => true), some = lists => lists.filter(l => l.length);
  return { tempo: some([pick(k => k === "drums"), pick(k => k === "click"), pick(k => k === "bass"), pick(k => !["vocals", "click", "talk"].includes(k)), every]), key: some([pick(k => !["vocals", "drums", "click", "talk", "mr"].includes(k)), pick(k => k === "mr"), pick(k => k === "vocals"), every]) };
}
/* read(트랙 번호들, from, count): 그 트랙들을 더한 소리(모노) → { v, key: [{ start, end, root?, minor? }], tempo: [{ start, end, bpm? }] } */
export async function analyze({ names, powers, frames }, read) {
  const { tempo, key } = choices(names, powers), seen = new Set(); let beat = null, tone = null;
  for (const list of tempo) { if (seen.has(`${list}`)) continue; seen.add(`${list}`); const t = tempoFrom(await onsets((a, n) => read(list, a, n), frames), frames / RATE, list === tempo[0] && names.some((n, i) => i === list[0] && keepsKey(n))); if (!beat || t.sure > beat.sure) beat = t; if (t.sure >= BEAT * 1.5) break; }
  for (const list of key) { const k = keyFrom(await chroma((a, n) => read(list, a, n), frames), frames / RATE); tone = k; if (k.sure >= KEY) break; }
  const bare = r => (r?.sections ?? []).map(({ sure, ...s }) => s); return { v: FOUND, key: bare(tone), tempo: bare(beat) };
}
