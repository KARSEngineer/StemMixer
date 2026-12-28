/* 파일에 적힌 원래 키와 BPM. MP3는 ID3(TKEY, TBPM), FLAC는 KEY와 BPM. 둘 다 영문과 숫자라서 나머지 글자는 버리고 봄 */
const ascii = (u, from, to) => String.fromCharCode(...u.subarray(from, Math.min(to, from + 200)).filter(c => c > 31 && c < 127));
const be = (u, p, n = 4, bits = 8) => { let v = 0; for (let i = 0; i < n; i++) v = v * 2 ** bits + u[p + i]; return v; };
const NOTE = { C: 0, D: 2, E: 4, F: 5, G: 7, A: 9, B: 11 };

/* "F#m", "Bb", "A minor" → { root: 0~11, minor } */
export function keyOf(text) {
  const m = /^([A-G])([#b]?) ?(m|M|[Mm]in(?:or)?|[Mm]aj(?:or)?)?$/.exec(text.trim()); if (!m) return {};
  const root = (NOTE[m[1]] + { "": 0, "#": 1, b: 11 }[m[2]]) % 12; return /^(m|[Mm]in.*)$/.test(m[3] ?? "") ? { root, minor: true } : { root };
}
export function bpmOf(text) { const bpm = Math.round(parseFloat(text.replace(",", ".")) * 10) / 10; return bpm >= 20 && bpm <= 400 ? { bpm } : {}; }

/* 비어 있는 것만 채움. 키는 음과 장단조를 한 덩어리로 봄 */
export function filled(own = {}, more = {}) {
  const { root, minor } = own.root === undefined ? more : own, bpm = own.bpm ?? more.bpm; return { ...root === undefined ? {} : { root }, ...root !== undefined && minor ? { minor } : {}, ...bpm ? { bpm } : {} };
}

function id3(u) {
  let p = 0, out = {};
  while (ascii(u, p, p + 3) === "ID3") {
    const v = u[p + 3], flags = u[p + 5], end = p + 10 + be(u, p + 6, 4, 7), short = v === 2, head = short ? 6 : 10; let b = u.subarray(p + 10, end);
    if (flags & 128 && v < 4) b = b.filter((c, i) => c || b[i - 1] !== 255); // FF 뒤에 끼워 넣은 00을 뺌
    let q = flags & 64 && !short ? v === 4 ? be(b, 0, 4, 7) : 4 + be(b, 0) : 0;
    while (q + head <= b.length && b[q]) {
      const name = ascii(b, q, q + (short ? 3 : 4)), n = short ? be(b, q + 3, 3) : be(b, q + 4, 4, v === 4 ? 7 : 8), at = q + head + 1 + (v === 4 && b[q + 9] & 1 ? 4 : 0); if (!n) break;
      if (name === "TKEY" || name === "TKE") out = filled(out, keyOf(ascii(b, at, q + head + n))); if (name === "TBPM" || name === "TBP") out = filled(out, bpmOf(ascii(b, at, q + head + n)));
      q += head + n;
    }
    p = end + (flags & 16 ? 10 : 0);
  }
  return out;
}
function flac(u) {
  const le = p => u[p] + u[p + 1] * 256 + u[p + 2] * 65536 + u[p + 3] * 2 ** 24; let out = {};
  for (let p = 4, last = false; !last && p + 4 < u.length;) {
    last = u[p] > 127; const kind = u[p] & 127, end = p + 4 + be(u, p + 1, 3); let q = p + 4; p = end; if (kind !== 4) continue;
    q += 4 + le(q) + 4; while (q + 4 < end) { const n = le(q), [name, value = ""] = ascii(u, q + 4, q + 4 + n).split("="); q += 4 + n; if (/^(initial ?)?key$/i.test(name)) out = filled(out, keyOf(value)); if (/^(bpm|tempo)$/i.test(name)) out = filled(out, bpmOf(value)); }
  }
  return out;
}
export const tagged = u => ascii(u, 0, 3) === "ID3" ? id3(u) : ascii(u, 0, 4) === "fLaC" ? flac(u) : {};
