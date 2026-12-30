/* 소리 크기(LUFS, ITU-R BS.1770)와 최고점. StemSplitter의 core/loudness.py와 같은 방법:
   트랙 둘씩 곱한 크기를 0.1초마다 한 번만 재 두면, 볼륨과 솔로를 바꿔도 곡 전체의 크기를 다시 재지 않고 바로 앎 */
import { BUCKET, CHUNK, Strip } from "./worklet.js";

export const MEASURED = 1;               // 재는 방법을 바꾸면 올림. 이미 잰 곡도 다시 잼
export const TARGET = -16, MOST = 20;    // 맞출 크기(LUFS)와, 거의 비어 있는 트랙을 키우는 한도(dB)
const RATE = 48000, FRAME = RATE / 10;   // 0.1초. 표준의 0.4초 블록은 이것 넷
const BATCH = 8;                         // 한 번에 읽는 덩어리 수(2.7초)
const FLOOR = 10 ** ((-70 + .691) / 10);

/* 귀에 들리는 크기에 맞춘 거름망 둘(고음 올리기, 저음 깎기)을 이어서 */
const [SHELF, PASS] = (() => {
  const k = Math.tan(Math.PI * 1681.974450955533 / RATE), q = .7071752369554196, vh = 10 ** (3.999843853973347 / 20), vb = vh ** .4996667741545416, a = 1 + k / q + k * k;
  const j = Math.tan(Math.PI * 38.13547087602444 / RATE), p = .5003270373238773, b = 1 + j / p + j * j;
  return [[(vh + vb * k / q + k * k) / a, 2 * (k * k - vh) / a, (vh - vb * k / q + k * k) / a, 2 * (k * k - 1) / a, (1 - k / q + k * k) / a], [1, -2, 1, 2 * (j * j - 1) / b, (1 - j / p + j * j) / b]];
})();
class Ear {
  constructor() { this.a = this.b = this.c = this.d = 0; }
  /* from[at], from[at + step], …를 걸러서 to에. 모두 0이면 false */
  run(from, at, step, to, n, scale) {
    const [b0, b1, b2, a1, a2] = SHELF, [, , , e1, e2] = PASS; let { a, b, c, d } = this, any = Math.abs(a) + Math.abs(b) + Math.abs(c) + Math.abs(d) > 1e-12;
    if (!any) { for (let i = 0, j = at; i < n; i++, j += step) if (from[j]) { any = true; break; } if (!any) { this.a = this.b = this.c = this.d = 0; to.fill(0, 0, n); return false; } }
    for (let i = 0, j = at; i < n; i++, j += step) {
      const x = from[j] * scale, y = b0 * x + a; a = b1 * x - a1 * y + b; b = b2 * x - a2 * y;
      const z = y + c; c = -2 * y - e1 * z + d; d = y - e2 * z; to[i] = z;
    }
    this.a = a; this.b = b; this.c = c; this.d = d; return true;
  }
}

/* read(first, count): 덩어리 [first, first + count)의 16비트 소리. 덩어리마다 트랙 순서로 이어진 것 */
async function* chunks(frames, read) {
  const all = Math.ceil(frames / CHUNK);
  for (let c = 0; c < all; c += BATCH) { const count = Math.min(BATCH, all - c), data = await read(c, count); for (let k = 0; k < count; k++) yield [c + k, data, k]; }
}
/* 0.1초마다 끊어서 act(처음, 끝, 다 찼는지) */
function split(from, act) { for (let i = 0; i < CHUNK;) { const n = Math.min(CHUNK - i, FRAME - (from + i) % FRAME); act(i, i + n, (from + i + n) % FRAME === 0); i += n; } }

/* 곡마다 한 번. power: 0.1초마다, 트랙 둘씩(자기 자신 포함), 왼쪽과 오른쪽의 평균 크기 */
export async function measure({ tracks: n, frames }, read) {
  const pairs = n * (n + 1) / 2, power = new Float32Array(Math.floor(frames / FRAME) * pairs * 2), sum = new Float64Array(pairs * 2), ears = Array.from({ length: n * 2 }, () => new Ear()), X = ears.map(() => new Float32Array(CHUNK)), on = []; let at = 0;
  for await (const [c, data, k] of chunks(frames, read)) {
    for (let s = 0; s < n * 2; s++) on[s] = ears[s].run(data, (k * n + (s >> 1)) * CHUNK * 2 + (s & 1), 2, X[s], CHUNK, 1 / 32768);
    split(c * CHUNK, (a, b, full) => {
      for (let i = 0, p = 0; i < n; i++) for (let j = i; j < n; j++) for (let s = 0; s < 2; s++, p++) {
        if (!on[i * 2 + s] || !on[j * 2 + s]) continue; const x = X[i * 2 + s], y = X[j * 2 + s]; let v = 0; for (let q = a; q < b; q++) v += x[q] * y[q]; sum[p] += v;
      }
      if (full && at < power.length) { for (let p = 0; p < sum.length; p++) power[at++] = sum[p] / FRAME; } if (full) sum.fill(0);
    });
  }
  return { v: MEASURED, tracks: n, power };
}

/* 0.1초마다의 크기 → LUFS. 조용한 곳은 빼고 셈. 소리가 없으면 null */
function gated(power) {
  const mean = list => list.reduce((a, b) => a + b, 0) / list.length, blocks = []; for (let i = 3; i < power.length; i++) blocks.push((power[i] + power[i - 1] + power[i - 2] + power[i - 3]) / 4);
  let loud = blocks.filter(v => v > FLOOR); if (!loud.length) return null; const gate = mean(loud) / 10; loud = loud.filter(v => v > gate); return -.691 + 10 * Math.log10(mean(loud));
}
/* 트랙마다 이 크기(l, r)로 섞은 곡 전체의 LUFS */
export function loudness({ tracks: n, power }, gains) {
  const pairs = n * (n + 1) / 2, w = [], out = new Float64Array(power.length / (pairs * 2)); let p = 0;
  for (let i = 0; i < n; i++) for (let j = i; j < n; j++) for (const s of ["l", "r"]) { const v = gains[i][s] * gains[j][s] * (i === j ? 1 : 2); if (v) w.push([p, v]); p++; }
  for (const [q, v] of w) for (let f = 0, i = q; f < out.length; f++, i += pairs * 2) out[f] += power[i] * v;
  return gated(out);
}
/* 아직 재지 못한 곡: 파형 값(트랙마다 제곱평균 × 512)으로 어림잡음 */
export function guess(peaks, gains) {
  const out = new Float64Array(Math.max(0, ...peaks.map(p => p.length))); peaks.forEach((p, t) => { const g = (gains[t].l ** 2 + gains[t].r ** 2) / 512 ** 2; if (g) p.forEach((v, i) => out[i] += v * v * g); });
  return gated(out);
}
/* 이만큼 키우거나 줄임(dB) */
export const evening = lufs => lufs === null ? 0 : Math.min(TARGET - lufs, MOST);

/* 이 믹스를 끝까지 섞어 봄. peaks: 파형 한 칸마다의 최고점(1 = 0dB). 음색을 바꾼 믹스는 미리 잰 값으로 알 수 없으므로 크기(lufs)도 잼.
   go()가 false면 그만둠(그사이 믹스가 또 바뀜) */
export async function scan({ tracks: n, frames, strips: set }, read, go = () => true) {
  const strips = set.map(s => { const x = new Strip(RATE); x.set(s); return x; }), toned = strips.some((s, t) => !s.flat && (set[t].l || set[t].r)), peaks = new Float32Array(Math.ceil(frames / BUCKET)), L = new Float32Array(CHUNK), R = new Float32Array(CHUNK), X = new Float32Array(CHUNK), Y = new Float32Array(CHUNK), ears = [new Ear(), new Ear()], power = []; let sum = 0;
  for await (const [c, data, k] of chunks(frames, read)) {
    if (!go()) return null; L.fill(0); R.fill(0);
    strips.forEach((s, t) => {
      const { l, r } = set[t]; if (!l && !r) return; let j = (k * n + t) * CHUNK * 2;
      if (s.flat) { const a = l / 32768, b = r / 32768; for (let i = 0; i < CHUNK; i++) { L[i] += (data[j++] || 0) * a; R[i] += (data[j++] || 0) * b; } return; }
      for (let i = 0; i < CHUNK; i++) { X[i] = (data[j++] || 0) / 32768; Y[i] = (data[j++] || 0) / 32768; } s.tone(X, Y, CHUNK); for (let i = 0; i < CHUNK; i++) { L[i] += X[i] * l; R[i] += Y[i] * r; }
    });
    for (let b = 0; b < CHUNK / BUCKET && c * CHUNK / BUCKET + b < peaks.length; b++) { let top = 0; for (let i = b * BUCKET; i < (b + 1) * BUCKET; i++) { const x = Math.abs(L[i]), y = Math.abs(R[i]); if (x > top) top = x; if (y > top) top = y; } peaks[c * CHUNK / BUCKET + b] = top; }
    if (toned) { ears[0].run(L, 0, 1, X, CHUNK, 1); ears[1].run(R, 0, 1, Y, CHUNK, 1); split(c * CHUNK, (a, b, full) => { for (let i = a; i < b; i++) sum += X[i] * X[i] + Y[i] * Y[i]; if (full) { power.push(sum / FRAME); sum = 0; } }); }
  }
  return { peaks, ...toned && { lufs: gated(power.slice(0, Math.floor(frames / FRAME))) } };
}
