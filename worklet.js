/* 모든 트랙을 같은 샘플 위치에서 읽어 한꺼번에 섞음.
   소리는 CHUNK 프레임씩 모든 트랙이 한 덩어리로 오므로, 늦게 와도 트랙끼리 어긋나지 않고 다 함께 기다림. */
export const CHUNK = 16384;
export const BUCKET = 4096; // 파형 한 칸의 프레임 수
const FADE = 240;       // 멈춤, 이동, 반복 이음매에서 소리가 튀지 않게 줄였다 키우는 길이(5ms)
const AHEAD = 10;       // 미리 읽어 두는 덩어리 수(약 3.4초)
const REPORT = 1600;    // 화면에 알리는 간격(약 33ms)
const K = 1 / 32768;

class Biquad {
  constructor() { this.b0 = 1; this.b1 = this.b2 = this.a1 = this.a2 = 0; this.reset(); }
  reset() { this.z1 = this.z2 = this.y1 = this.y2 = 0; }
  set(kind, freq, db, rate) {
    const A = 10 ** (db / 40), w = 2 * Math.PI * Math.min(freq, rate * .45) / rate, c = Math.cos(w), s = Math.sin(w);
    let b0, b1, b2, a0, a1, a2;
    if (kind === "mid") {
      const q = s / (2 * .8);
      b0 = 1 + q * A; b1 = -2 * c; b2 = 1 - q * A; a0 = 1 + q / A; a1 = b1; a2 = 1 - q / A;
    } else {
      const q = s / 2 * Math.SQRT2 * 2 * Math.sqrt(A), m = kind === "low" ? 1 : -1;
      b0 = A * (A + 1 - m * (A - 1) * c + q); b1 = 2 * m * A * (A - 1 - m * (A + 1) * c); b2 = A * (A + 1 - m * (A - 1) * c - q);
      a0 = A + 1 + m * (A - 1) * c + q; a1 = -2 * m * (A - 1 + m * (A + 1) * c); a2 = A + 1 + m * (A - 1) * c - q;
    }
    this.b0 = b0 / a0; this.b1 = b1 / a0; this.b2 = b2 / a0; this.a1 = a1 / a0; this.a2 = a2 / a0;
  }
  run(L, R, n) {
    const { b0, b1, b2, a1, a2 } = this; let { z1, z2, y1, y2 } = this;
    for (let i = 0; i < n; i++) {
      const x = L[i], l = b0 * x + z1; z1 = b1 * x - a1 * l + z2; z2 = b2 * x - a2 * l; L[i] = l;
      const y = R[i], r = b0 * y + y1; y1 = b1 * y - a1 * r + y2; y2 = b2 * y - a2 * r; R[i] = r;
    }
    if (Math.abs(z1) + Math.abs(y1) < 1e-15) z1 = z2 = y1 = y2 = 0;
    this.z1 = z1; this.z2 = z2; this.y1 = y1; this.y2 = y2;
  }
}

/* 채널 하나(또는 전체): 음색과 좌우별 크기 */
export class Strip {
  constructor(rate) { this.rate = rate; this.eq = [new Biquad(), new Biquad(), new Biquad()]; this.on = [false, false, false]; this.key = ""; this.l = this.r = 0; this.tl = this.tr = 1; }
  set({ l, r, low = 0, mid = 0, high = 0, freq = 1000 }) {
    this.tl = l; this.tr = r;
    const key = `${low} ${mid} ${high} ${freq}`; if (key === this.key) return;
    this.key = key; this.on = [low !== 0, mid !== 0, high !== 0];
    this.eq[0].set("low", 120, low, this.rate); this.eq[1].set("mid", freq, mid, this.rate); this.eq[2].set("high", 8000, high, this.rate);
  }
  get flat() { return !this.on[0] && !this.on[1] && !this.on[2]; }
  tone(L, R, n) { for (let i = 0; i < 3; i++) if (this.on[i]) this.eq[i].run(L, R, n); }
  reset() { this.eq.forEach(e => e.reset()); }
  /* 한 번에 바뀌면 지직거리므로 조금씩 따라감 */
  step() { this.nl = toward(this.l, this.tl); this.nr = toward(this.r, this.tr); }
  settle() { this.l = this.nl; this.r = this.nr; }
  /* 조용할 때는 바로 맞춤. 안 그러면 처음 0.07초 동안 소리가 작게 시작함 */
  snap() { this.l = this.tl; this.r = this.tr; }
}
const toward = (a, b) => Math.abs(b - a) < 1e-4 ? b : a + (b - a) * .3;

/* 임계값을 넘을 때만 줄임. 한 블록 늦게 내보내면서 미리 봄 */
class Limiter {
  constructor(n = 128) { this.L = new Float32Array(n); this.R = new Float32Array(n); this.need = 1; this.g = 1; }
  run(L, R, top) {
    const n = L.length; let peak = 0;
    for (let i = 0; i < n; i++) { const a = Math.abs(L[i]), b = Math.abs(R[i]); if (a > peak) peak = a; if (b > peak) peak = b; }
    const next = peak > top ? top / peak : 1, from = this.g, to = Math.min(this.need, next, from + .018), d = (to - from) / n;
    for (let i = 0; i < n; i++) {
      const g = from + d * (i + 1), l = this.L[i], r = this.R[i];
      this.L[i] = L[i]; this.R[i] = R[i]; L[i] = l * g; R[i] = r * g;
    }
    this.g = to; this.need = next;
  }
}

/* 키·템포: Signalsmith Stretch(stretch.wasm). 넣은 소리가 before(넣는 쪽) + behind(나오는 쪽)만큼 늦게 나옴.
   units[0]은 키를 바꾸는 트랙, units[1]은 드럼처럼 키를 그대로 두는 트랙. 둘은 늦는 길이가 같아서 어긋나지 않음 */
export class Stretch {
  constructor(bytes, rate) {
    const no = () => 0, e = this.e = new WebAssembly.Instance(new WebAssembly.Module(bytes), { wasi_snapshot_preview1: { fd_close: no, fd_seek: no, fd_write: no } }).exports; e._initialize();
    this.limit = 8000 / rate; this.most = e.most(); const made = [e.make(rate), e.make(rate)]; this.before = e.before(made[0]); this.behind = e.behind(made[0]);
    this.units = made.map(u => ({ u })); this.look();
    this.late = this.before + this.behind; this.dl = new Float32Array(this.late); this.dr = new Float32Array(this.late); this.d = 0;
  }
  /* 엔진 메모리가 늘어나면 보던 자리가 끊기므로 다시 잡음 */
  look() { const { e, most } = this, b = this.buffer = e.memory.buffer, at = (p, c) => new Float32Array(b, p + c * most * 4, most); for (const x of this.units) { const i = e.input(x.u), o = e.output(x.u); x.L = at(i, 0); x.R = at(i, 1); x.outL = at(o, 0); x.outR = at(o, 1); } }
  reset(key) { for (const { u } of this.units) this.e.reset(u); this.dl.fill(0); this.dr.fill(0); this.d = 0; this.shift(key); this.e.shift(this.units[1].u, 0, 0); if (this.e.memory.buffer !== this.buffer) this.look(); }
  shift(key) { this.e.shift(this.units[0].u, key, this.limit); }
  run(i, n, len) { this.e.run(this.units[i].u, n, len); if (this.e.memory.buffer !== this.buffer) this.look(); }
  /* 템포를 안 바꿀 때 드럼은 처리하지 않고 같은 길이만큼 늦추기만 함: 소리가 그대로임 */
  hold(n) {
    const { L, R, outL, outR } = this.units[1], { dl, dr, late } = this; let d = this.d;
    for (let i = 0; i < n; i++) { outL[i] = dl[d]; outR[i] = dr[d]; dl[d] = L[i]; dr[d] = R[i]; if (++d === late) d = 0; } this.d = d;
  }
}
const ROLL = 7200, STEP = 256; // 새 자리에서 시작할 때 미리 넣는 앞부분과, 그것을 나눠 넣는 크기

export class Mixer {
  constructor(rate, { ask, tell }) {
    this.rate = rate; this.ask = ask; this.tell = tell;
    this.main = new Strip(rate); this.main.set({ l: 1, r: 1 }); this.limit = .97; this.out = 1;
    this.lims = [new Limiter(), new Limiter()]; this.tl = new Float32Array(1024); this.tr = new Float32Array(1024);
    this.stretch = null; this.key = 0; this.tempo = 1; this.want = 0; this.starved = 0; this.load({ gen: 0, tracks: 0, frames: 0 });
  }
  load({ gen, tracks, frames, at = 0, fixed = [] }) {
    this.gen = gen; this.n = tracks; this.frames = frames; this.pos = at; this.jump = null; this.playing = false; this.gate = 0; this.loop = null; this.flowing = false;
    this.chunks = new Map(); this.asked = new Set(); this.strips = Array.from({ length: tracks }, () => new Strip(this.rate));
    this.levels = new Float32Array(tracks); this.peak = this.top = 0; this.since = 0; this.stalled = false; this.fixed = fixed; this.kind = this.want; if (this.kind) this.begin(at); this.fetch();
  }
  /* 키(반음)와 템포(배). kind: 0 그대로, 1 키만, 2 템포만, 3 둘 다. 바뀌면 소리를 잠깐 줄였다가 그 자리에서 이어감 */
  tune({ key = this.key, tempo = this.tempo } = {}) {
    this.key = key; this.tempo = tempo; this.want = this.stretch ? (key !== 0) + (tempo !== 1) * 2 : 0; if (this.kind && this.kind === this.want) this.stretch.shift(key);
  }
  set({ tracks, main, limit = .97, out = 1 }) {
    tracks?.forEach((t, i) => this.strips[i]?.set(t)); if (main) this.main.set(main); this.limit = limit; this.out = out;
  }
  play(on) { this.playing = on; this.fetch(); }
  seek(frame) {
    frame = Math.max(0, Math.min(this.frames - 1, Math.round(frame))); this.flowing = false;
    if (this.gate === 0 && !this.kind) this.pos = frame; else this.jump = frame;
    this.fetch();
  }
  setLoop(loop) { this.loop = loop && loop.b > loop.a ? { a: Math.round(loop.a), b: Math.min(this.frames, Math.round(loop.b)) } : null;
    if (this.kind && this.live && this.jump === null && (this.marks.length > 1 || this.loop && this.pos >= this.loop.b && this.heard() < this.loop.b)) this.jump = this.heard(); // 먼저 읽어 둔 소리가 새 구간과 다름
    this.fetch();
  }
  chunk(gen, index, data) { if (gen !== this.gen) return; this.asked.delete(index); this.chunks.set(index, data); }

  has(p) { return p >= this.frames || this.chunks.has(Math.floor(p / CHUNK)); }
  /* 앞으로 필요한 덩어리를 청하고, 지난 것은 버림 */
  fetch() {
    if (!this.n) return;
    const want = new Set(), loop = this.loop, from = this.jump ?? this.pos, near = f => { for (let k = 0; k < 3; k++) want.add(Math.max(0, Math.floor(f / CHUNK) - k)); }; let p = this.jump !== null && this.want ? Math.max(0, from - ROLL) : from;
    for (let k = 0; k < AHEAD && p < this.frames; k++) {
      const c = Math.floor(p / CHUNK), next = (c + 1) * CHUNK; want.add(c);
      p = loop && p < loop.b && next >= loop.b ? loop.a : next;
    }
    if (loop) for (const c of [Math.floor(loop.a / CHUNK), Math.floor(loop.a / CHUNK) + 1]) if (c * CHUNK < this.frames) want.add(c);
    if (this.stretch) { near(from); if (loop) { near(loop.a); near(loop.b - 1); } } // 키·템포를 바꾸면 조금 앞에서 다시 시작하므로 바로 앞부분도 남겨 둠
    const need = [...want].filter(c => !this.chunks.has(c) && !this.asked.has(c));
    if (need.length) { need.forEach(c => this.asked.add(c)); this.ask({ gen: this.gen, need }); }
    if (this.chunks.size > want.size + 4) {
      const now = Math.floor(this.pos / CHUNK);
      for (const c of this.chunks.keys()) if (!want.has(c) && c !== now && c !== now + 1) this.chunks.delete(c);
    }
  }

  /* 지금 들리는 자리. 키·템포를 바꾸면 읽는 자리(pos)보다 조금 뒤.
     여기서부터 다시 읽기도 하므로 꼭 정수. 소수 자리에는 소리가 없어서 빈 값(NaN)이 엔진에 들어가고, 앱을 다시 켤 때까지 아무 소리도 안 나옴 */
  heard() {
    if (this.jump !== null) return this.jump; if (!this.kind) return this.pos; if (!this.live) return this.goal;
    const h = this.fed - this.stretch.before - this.stretch.behind * this.tempo, m = this.marks; while (m.length > 1 && m[1].at <= h) m.shift(); return Math.min(this.frames, Math.max(0, Math.round(m[0].pos + h - m[0].at)));
  }
  begin(at) { this.goal = at; this.pos = Math.max(0, at - ROLL); this.roll = at - this.pos; this.fed = 0; this.carry = 0; this.rise = FADE; this.marks = [{ at: 0, pos: this.pos }]; this.live = false; this.stretch.reset(this.key); }

  render(L, R) {
    const len = L.length; L.fill(0); R.fill(0); this.stalled = false; if (this.gate === 0) this.main.snap(); this.main.step(); let ended = false;
    if (this.kind !== this.want && this.jump === null) this.jump = this.heard();
    if (this.gate === 0 && this.jump !== null) { const at = this.jump; this.jump = null; this.flowing = false; this.kind = this.want; this.strips.forEach(s => s.reset()); this.main.reset(); if (this.kind) this.begin(at); else this.pos = at; this.fetch(); }
    if (this.n) ended = this.kind ? this.tuned(L, R, len) : this.direct(L, R, len);
    this.finish(L, R, len);
    this.since += len;
    if (ended || this.since >= REPORT) {
      this.tell({ gen: this.gen, pos: this.heard(), playing: this.playing, stalled: this.stalled, ended, levels: this.levels.slice(), peak: this.peak, top: this.top, starved: this.starved });
      this.levels.fill(0); this.peak = this.top = 0; this.since = 0; this.fetch();
    }
  }
  direct(L, R, len) {
    let done = 0, ended = false; for (const s of this.strips) { if (this.gate === 0) s.snap(); s.step(); }
    while (done < len) {
      if (this.gate === 0 && (this.jump !== null || !this.playing)) break;
      const loop = this.loop && this.pos < this.loop.b ? this.loop : null, end = loop ? loop.b : this.frames, tail = loop ? end - FADE : end;
      const near = this.pos + len + FADE;
      if (this.gate === 0 && !(this.has(this.pos) && (near >= end || this.has(near)))) {
        if (this.flowing) { this.starved++; this.flowing = false; }
        this.stalled = true; break;
      }
      if (this.pos >= end) { this.playing = false; this.pos = 0; this.gate = 0; ended = true; break; }
      const at = this.pos % CHUNK, n = Math.min(len - done, CHUNK - at, (this.pos < tail ? tail : end) - this.pos);
      const ahead = this.pos + n + FADE, open = this.playing && this.jump === null && this.pos < tail && (ahead >= end || this.has(ahead));
      this.add(L, R, L, R, done, n, len, this.chunks.get(Math.floor(this.pos / CHUNK)), at);
      let g = this.gate; const d = (open ? 1 : -1) / FADE;
      if (g !== 1 || !open) for (let i = done; i < done + n; i++) { g = Math.max(0, Math.min(1, g + d)); L[i] *= g; R[i] *= g; }
      this.gate = g < 1e-6 ? 0 : g; if (g === 1) this.flowing = true;
      this.pos += n; done += n;
      if (loop && this.pos >= loop.b) { this.pos = loop.a; this.gate = 0; }
    }
    for (const s of this.strips) s.settle(); return ended;
  }

  /* 키나 템포를 바꿔 재생. 멈춤과 이동은 나오는 소리에서 줄이고, 구간 이음매는 넣는 소리에서 줄임 */
  tuned(L, R, len) {
    if (this.gate === 0) {
      if (!this.playing) return false;
      if (!this.live) { // 새 자리: 앞부분을 두 번씩 나눠 넣어 두고, 다 되면 소리를 냄
        for (let k = 0; k < 2 && !this.live; k++) {
          const left = Math.ceil((this.roll + this.stretch.before + this.stretch.behind * this.tempo - this.fed) / this.tempo); if (left <= 0) { this.live = true; break; }
          if (!this.feed(Math.min(STEP, left))) { this.stalled = true; return false; }
        }
        if (!this.live) return false;
      }
    }
    const open = this.playing && this.jump === null && this.ready(len * 2 + FADE * 2);
    if (!this.feed(len)) { if (this.flowing) { this.starved++; this.flowing = false; } this.gate = 0; this.stalled = true; return false; }
    const [a, b] = this.stretch.units, two = this.two; let g = this.gate; const d = (open ? 1 : -1) / FADE;
    for (let i = 0; i < len; i++) { if (g !== 1 || !open) g = Math.max(0, Math.min(1, g + d)); L[i] = (a.outL[i] + (two ? b.outL[i] : 0)) * g; R[i] = (a.outR[i] + (two ? b.outR[i] : 0)) * g; }
    this.gate = g < 1e-6 ? 0 : g; if (g === 1) this.flowing = true;
    if (this.heard() < this.frames) return false;
    this.playing = false; this.gate = 0; this.begin(0); return true;
  }
  /* 앞으로 n개를 읽을 수 있는지. 구간 끝을 넘으면 구간 처음을 봄 */
  ready(n) { const to = this.pos + n, loop = this.loop; return this.has(this.pos) && (loop && this.pos < loop.b && to >= loop.b ? this.has(loop.a) && this.has(Math.min(loop.b - 1, to)) : this.has(to)); }
  /* 나올 소리 out개만큼 넣고 돌림 */
  feed(out) {
    const n = Math.floor(this.carry + out * this.tempo); if (!this.ready(n)) return false; this.carry += out * this.tempo - n;
    const { units: [a, b] } = this.stretch, two = this.two = !!(this.kind & 1) && this.fixed.some(Boolean); a.L.fill(0, 0, n); a.R.fill(0, 0, n); if (two) { b.L.fill(0, 0, n); b.R.fill(0, 0, n); }
    if (this.fed === 0) for (const s of this.strips) s.snap();
    for (const s of this.strips) s.step(); let done = 0;
    while (done < n && this.pos < this.frames) {
      const loop = this.fed + done >= this.roll && this.loop && this.pos < this.loop.b ? this.loop : null, end = loop ? loop.b : this.frames, at = this.pos % CHUNK, m = Math.min(n - done, CHUNK - at, end - this.pos);
      this.add(a.L, a.R, two ? b.L : a.L, two ? b.R : a.R, done, m, n, this.chunks.get(Math.floor(this.pos / CHUNK)), at);
      if (this.rise < FADE || loop && this.pos + m > end - FADE) for (let i = 0; i < m; i++) { const g = Math.min(1, this.rise / FADE, loop ? (end - this.pos - i) / FADE : 1); if (this.rise < FADE) this.rise++; a.L[done + i] *= g; a.R[done + i] *= g; if (two) { b.L[done + i] *= g; b.R[done + i] *= g; } }
      this.pos += m; done += m; if (loop && this.pos >= loop.b) { this.pos = loop.a; this.rise = 0; this.marks.push({ at: this.fed + done, pos: loop.a }); }
    }
    if (done < n) this.pos += n - done; // 곡이 끝난 뒤에는 조용한 소리를 넣어 남은 소리를 마저 냄
    for (const s of this.strips) s.settle(); this.fed += n; this.stretch.run(0, n, out); if (two) this.kind === 1 ? this.stretch.hold(n) : this.stretch.run(1, n, out); return true;
  }
  /* 트랙을 더함. 키를 그대로 두는 트랙은 FL, FR에 */
  add(ML, MR, FL, FR, done, n, len, data, at) {
    if (!data) return;
    const X = this.tl, Y = this.tr;
    for (let t = 0; t < this.n; t++) {
      const s = this.strips[t], L = this.fixed[t] ? FL : ML, R = this.fixed[t] ? FR : MR, o = (t * CHUNK + at) * 2; let top = this.levels[t];
      for (let i = o; i < o + n * 2; i += 6) { const a = Math.abs(data[i]) * K; if (a > top) top = a; }
      this.levels[t] = top;
      if (s.l === 0 && s.r === 0 && s.nl === 0 && s.nr === 0) continue;
      for (let i = 0, j = o; i < n; i++) { X[i] = data[j++] * K; Y[i] = data[j++] * K; }
      if (!s.flat) s.tone(X, Y, n);
      const dl = (s.nl - s.l) / len, dr = (s.nr - s.r) / len; let gl = s.l + dl * done, gr = s.r + dr * done;
      for (let i = 0; i < n; i++) { L[done + i] += X[i] * (gl += dl); R[done + i] += Y[i] * (gr += dr); }
    }
  }
  finish(L, R, len) {
    const m = this.main; if (!m.flat) m.tone(L, R, len);
    if (m.l !== 1 || m.r !== 1 || m.nl !== 1 || m.nr !== 1) {
      const dl = (m.nl - m.l) / len, dr = (m.nr - m.r) / len; let l = m.l, r = m.r;
      for (let i = 0; i < len; i++) { L[i] *= l += dl; R[i] *= r += dr; }
    }
    m.settle();
    for (let i = 0; i < len; i++) { const a = Math.abs(L[i]), b = Math.abs(R[i]); if (a > this.top) this.top = a; if (b > this.top) this.top = b; } // 리미터가 누르기 전의 최고점
    this.lims[0].run(L, R, this.limit);
    if (this.out !== 1) for (let i = 0; i < len; i++) { L[i] *= this.out; R[i] *= this.out; }
    this.lims[1].run(L, R, .97);
    for (let i = 0; i < len; i++) { const a = Math.abs(L[i]); if (a > this.peak) this.peak = a; }
  }
}

if (globalThis.registerProcessor) {
  registerProcessor("stem-mixer", class extends AudioWorkletProcessor {
    constructor() {
      super();
      let store = null;
      const mixer = this.mixer = new Mixer(sampleRate, { ask: m => store ? store.postMessage(m) : this.port.postMessage({ ask: m }), tell: m => this.port.postMessage(m) });
      this.spare = new Float32Array(128);
      this.port.onmessage = ({ data: m }) => {
        if (m.store) { store = m.store; store.onmessage = ({ data: c }) => mixer.chunk(c.gen, c.index, c.data); }
        if (m.relay) { store = null; mixer.asked.clear(); mixer.fetch(); } // 바로 잇는 길이 안 되는 브라우저에서는 화면 쪽을 거침
        if (m.chunk) mixer.chunk(m.chunk.gen, m.chunk.index, m.chunk.data);
        if (m.engine) try { mixer.stretch = new Stretch(m.engine, sampleRate); mixer.tune(); this.port.postMessage({ engine: true }); } catch (e) { this.port.postMessage({ engine: false, why: String(e) }); }
        if (m.tune) mixer.tune(m.tune);
        if (m.load) mixer.load(m.load);
        if (m.set) mixer.set(m.set);
        if ("loop" in m) mixer.setLoop(m.loop);
        if ("seek" in m) mixer.seek(m.seek);
        if ("play" in m) mixer.play(m.play);
      };
    }
    process(_, [out]) { this.mixer.render(out[0], out[1] ?? this.spare); return true; }
  });
}
