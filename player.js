/* 화면과 소리 사이. 섞기는 worklet.js, 읽기와 쓰기는 store-worker.js가 함 */
export const RATE = 48000; // 휴대폰 대부분이 쓰는 값. 가져올 때 여기에 맞춰 두면 재생할 때 바꾸지 않아도 됨

export const gain = db => db <= -47 ? 0 : 10 ** (db / 20);
/* 화면의 채널 하나를 좌우 크기와 음색으로 */
export const strip = (t, on = true) => {
  const g = on ? gain(t.vol) : 0;
  return { l: g * Math.min(1, 1 - t.pan), r: g * Math.min(1, 1 + t.pan), low: t.low, mid: t.mid, high: t.high, freq: t.freq ?? 1000 };
};

export class Store {
  constructor() {
    this.worker = new Worker(new URL("./store-worker.js", import.meta.url), { type: "module" }); this.waiting = new Map(); this.next = 1;
    this.worker.onmessage = ({ data }) => { const w = this.waiting.get(data.id); this.waiting.delete(data.id); data.error ? w.no(Object.assign(new Error(data.error.message), { name: data.error.name })) : w.yes(data.value); };
    this.worker.onerror = e => { for (const w of this.waiting.values()) w.no(new Error(e.message || "저장 공간을 쓸 수 없어요.")); this.waiting.clear(); };
  }
  call(op, more = {}, move = []) { return new Promise((yes, no) => { const id = this.next++; this.waiting.set(id, { yes, no }); this.worker.postMessage({ op, id, ...more }, move); }); }
}

export class Player extends EventTarget {
  constructor(store) { super(); this.store = store; this.gen = 0; this.song = null; this.time = 0; this.playing = false; this.levels = []; this.loop = null; this.params = null; this.starved = 0; this.peak = 0; }

  async start() {
    try { if (navigator.audioSession) navigator.audioSession.type = "playback"; } catch { /* 무음 스위치를 켜도 들리게(iOS 17부터) */ }
    const ctx = new AudioContext({ sampleRate: RATE, latencyHint: "balanced" }); this.ctx = ctx;
    await ctx.audioWorklet.addModule(new URL("./worklet.js", import.meta.url));
    if (ctx !== this.ctx) return;
    this.node = new AudioWorkletNode(ctx, "stem-mixer", { numberOfInputs: 0, outputChannelCount: [2] }); this.node.connect(ctx.destination);
    this.node.port.onmessage = ({ data }) => data.ask ? this.link?.postMessage(data.ask) : this.hear(data);
    const { port1, port2 } = new MessageChannel(); await this.store.call("connect", { port: port2 }, [port2]);
    if (this.relay) this.pass(port1); else this.node.port.postMessage({ store: port1 }, [port1]);
  }
  pass(port) { this.link = port; port.onmessage = ({ data }) => this.node?.port.postMessage({ chunk: data }, [data.data.buffer]); }
  /* 저장소와 소리 쪽이 바로 이어지지 않으면 여기를 거치게 함 */
  async detour() {
    this.relay = true; const { port1, port2 } = new MessageChannel(); await this.store.call("connect", { port: port2 }, [port2]);
    this.pass(port1); this.send({ relay: true });
  }
  send(m) { this.node?.port.postMessage(m); }

  async open(song) {
    this.pause(); this.song = song; this.time = 0; this.loop = null; this.levels = song.names.map(() => 0);
    await this.attach();
  }
  async attach() {
    const { song } = this, gen = ++this.gen, tracks = song.names.length;
    await this.store.call("open", { song: song.id, gen, tracks });
    if (gen !== this.gen) return;
    this.send({ load: { gen, tracks, frames: song.frames, at: Math.round(this.time * RATE) }, set: this.params ?? undefined, loop: frames(this.loop) });
  }
  close() { this.pause(); this.gen++; this.song = null; this.send({ load: { gen: this.gen, tracks: 0, frames: 0 } }); }

  /* 누른 순간에 불러야 iPhone에서 소리가 켜짐 */
  play() {
    if (!this.song) return;
    clearTimeout(this.rest); this.playing = true; this.moved = this.waited = performance.now(); this.ctx.resume().catch(() => {}); this.send({ play: true });
    clearInterval(this.watch); this.watch = setInterval(() => this.check(), 1000);
  }
  pause() {
    this.playing = false; clearInterval(this.watch); this.send({ play: false }); clearTimeout(this.rest);
    this.rest = setTimeout(() => this.playing || this.ctx?.suspend().catch(() => {}), 600);
  }
  seek(s) { this.time = Math.max(0, Math.min(this.song.frames / RATE - .05, s)); this.asked = performance.now(); this.send({ seek: this.time * RATE }); }
  setLoop(loop) { this.loop = loop && { ...loop }; this.send({ loop: frames(this.loop) }); }
  set(params) { this.params = params; this.send({ set: params }); }

  hear(m) {
    if (m.gen !== this.gen) return;
    this.levels = m.levels; this.starved = m.starved; this.peak = m.peak; this.stalled = m.stalled;
    if (!m.stalled) this.waited = performance.now();
    const at = m.pos / RATE; if (at !== this.last || m.stalled) this.moved = performance.now(); this.last = at;
    if (this.playing && performance.now() - (this.asked ?? 0) > 120) this.time = at;
    if (m.ended) { this.time = 0; this.pause(); this.dispatchEvent(new Event("change")); }
  }
  /* 전화나 화면 잠금 뒤에 소리가 돌아오지 않으면 소리 장치를 새로 엶 */
  async check() {
    if (this.playing && !document.hidden && this.stalled && !this.relay && performance.now() - this.waited > 1500) return this.detour();
    if (!this.playing || document.hidden || performance.now() - this.moved < 2500) return;
    this.moved = performance.now(); this.tries = (this.tries ?? 0) + 1;
    if (this.tries % 2) { this.ctx.resume().catch(() => {}); return; }
    const old = this.ctx; this.node.disconnect(); this.node = null; await this.start(); old.close().catch(() => {}); await this.attach(); if (this.playing) this.play();
  }
}
const frames = loop => loop && { a: loop.a * RATE, b: loop.b * RATE };
