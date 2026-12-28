/* MP3를 20초쯤씩 자름. 통째로 풀면 7분 트랙 하나에 메모리를 300MB 넘게 쓰고 한 번에 하나씩만 풀므로, 잘라서 여러 조각을 함께 풂.
   조각마다 앞을 조금 겹쳐서 풀고 버리면, 이은 소리가 통째로 푼 것과 샘플까지 같음 */
import { CHUNK } from "./worklet.js";

const KBPS = [0, 32, 40, 48, 56, 64, 80, 96, 112, 128, 160, 192, 224, 256, 320], HZ = [44100, 48000, 32000], FRAME = 1152;
const STEP = { 44100: 784, 48000: 768, 32000: 512 }; // 한 조각의 틀(프레임) 수. 48kHz로 바꾸면 CHUNK로 나누어떨어지고, 이음매의 샘플 자리가 어긋나지 않음
const LEAD = 49;                                     // 앞에 겹치는 틀. 앞 틀의 남는 자리에 소리를 나눠 담는 형식이라 앞부분 없이는 처음 몇 틀이 깨짐
export const SEAM = 64;                              // 이음매를 견주는 샘플 수

const word = (u, p, n = 4) => String.fromCharCode(...u.subarray(p, p + n));
/* 틀 하나의 크기. MPEG-1 Layer III가 아니면 0. CRC가 붙은 것은 안내 틀의 자리가 달라서 자르지 않음 */
function sizeAt(u, p) {
  if (u[p] !== 0xff || u[p + 1] !== 0xfb) return 0;
  const kbps = KBPS[u[p + 2] >> 4], hz = HZ[u[p + 2] >> 2 & 3]; return kbps && hz ? Math.floor(144000 * kbps / hz) + (u[p + 2] >> 1 & 1) : 0;
}
/* 앞에 붙은 꼬리표(ID3v2)를 건너뜀 */
export function afterTag(u) {
  let p = 0; while (word(u, p, 3) === "ID3") p += 10 + (u[p + 6] << 21 | u[p + 7] << 14 | u[p + 8] << 7 | u[p + 9]) + (u[p + 5] & 16 ? 10 : 0);
  return p;
}

/* rate는 풀어서 맞출 속도. 자를 수 없는 파일이면 null
   → { length, pieces: [{ first: 첫 덩어리, from, to: 파일에서 자를 곳, at: 푼 것에서 쓸 곳, count, long: 풀었을 때의 길이 }] } */
export function cut(u, rate) {
  let p = afterTag(u); while (u[p] === 0) p++;
  const start = p, hz = HZ[u[p + 2] >> 2 & 3], at = []; let skip = 0, lost = 0;
  for (let n; p + 4 <= u.length && (n = sizeAt(u, p)) && HZ[u[p + 2] >> 2 & 3] === hz && p + n <= u.length; p += n) at.push(p);
  if (!STEP[hz] || p < u.length && !["TAG", "APE", "LYR", "\0\0\0"].includes(word(u, p, 3)) && u.length - p > 1500) return null; // 가운데에 모르는 것이 있음
  /* 첫 틀은 소리가 아니라 안내일 수 있음. 소리를 만들 때 앞뒤에 덧붙인 길이도 여기에 있음 */
  const x = start + 4 + (u[start + 3] >> 6 === 3 ? 17 : 32), kind = word(u, x);
  if (kind === "Info" || kind === "Xing") {
    at.shift(); const has = u[x + 7], q = x + 8 + (has & 1 ? 4 : 0) + (has & 2 ? 4 : 0) + (has & 4 ? 100 : 0) + (has & 8 ? 4 : 0);
    if (["LAME", "Lavf", "Lavc"].includes(word(u, q))) { const before = u[q + 21] << 4 | u[q + 22] >> 4, behind = (u[q + 22] & 15) << 8 | u[q + 23]; skip = before + 529; lost = before + behind; }
  } else if (word(u, start + 36) === "VBRI") at.shift();
  const all = at.length, k = rate / hz, step = STEP[hz], big = Math.round(step * FRAME * k), head = Math.round(skip * k), length = Math.floor((all * FRAME - Math.max(lost, skip)) * k), more = Math.ceil((head + SEAM) / (FRAME * k)) + 1, pieces = [];
  if (all < step * 2 || big % CHUNK) return null; at.push(p);
  for (let s = 0, done = 0; done < length; s += step, done += big) {
    const lead = Math.min(s, LEAD), end = Math.min(all, s + step + more);
    pieces.push({ first: done / CHUNK, from: at[s - lead], to: at[end], at: Math.round(lead * FRAME * k) + head, count: Math.min(big, length - done), long: (end - s + lead) * FRAME * k });
  }
  return { length, pieces };
}
