import { keepsKey } from "./names.js";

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
  close() { this.worker.terminate(); }
  call(op, more = {}, move = []) { return new Promise((yes, no) => { const id = this.next++; this.waiting.set(id, { yes, no }); this.worker.postMessage({ op, id, ...more }, move); }); }
}

/* 소리 없는 30초. 크롬은 5초가 넘는 보통 오디오를 틀 때만 기기에 '음악 재생 중'이라고 알림.
   직접 섞은 소리만 내면 안드로이드가 화면을 끈 앱을 곧 멈추므로, 재생하는 동안 이것을 함께 틂. */
function silence(seconds = 30, rate = 8000) {
  const n = seconds * rate, wav = new Uint8Array(44 + n).fill(128, 44), v = new DataView(wav.buffer), word = (at, s) => [...s].forEach((c, i) => v.setUint8(at + i, c.charCodeAt(0)));
  word(0, "RIFF"); v.setUint32(4, 36 + n, true); word(8, "WAVEfmt "); v.setUint32(16, 16, true); v.setUint16(20, 1, true); v.setUint16(22, 1, true); v.setUint32(24, rate, true); v.setUint32(28, rate, true); v.setUint16(32, 1, true); v.setUint16(34, 8, true); word(36, "data"); v.setUint32(40, n, true);
  return URL.createObjectURL(new Blob([wav], { type: "audio/wav" }));
}

export class Player extends EventTarget {
  constructor(store) {
    super(); this.store = store; this.gen = 0; this.song = null; this.time = 0; this.playing = false; this.levels = []; this.loop = null; this.params = null; this.key = 0; this.tempo = 1; this.tunable = null; this.starved = 0; this.peak = 0; this.top = 0;
    const tag = this.tag = new Audio(); tag.preload = "none"; tag.loop = true; tag.src = silence(); // 재생할 때 읽음. 미리 읽으면 기기의 그래픽이 멈췄을 때 앱이 열리지 않음
    /* 전화가 오거나 이어폰이 빠지거나 다른 앱이 소리를 내면 기기가 tag를 멈추고, 끝나면 다시 틂. 그대로 따라감 */
    tag.addEventListener("pause", () => { if (this.playing && tag.paused) { this.pause(); this.say("change"); } });
    tag.addEventListener("play", () => { if (this.playing || tag.paused) return; if (!this.song) return tag.pause(); this.play(); this.say("change"); });
  }
  say(what) { this.dispatchEvent(new Event(what)); }

  async start() {
    try { if (navigator.audioSession) navigator.audioSession.type = "playback"; } catch { /* 무음 스위치를 켜도 들리게(iOS 17부터) */ }
    const ctx = new AudioContext({ sampleRate: RATE, latencyHint: "playback" }); this.ctx = ctx; // 화면이 꺼지면 소리 조각이 늦게 오므로 넉넉하게
    ctx.onstatechange = () => setTimeout(() => { if (ctx === this.ctx && this.playing && ctx.state === "suspended") ctx.resume().catch(() => {}); }, 400); // 전화가 온 것이면 그사이 tag가 멈춤
    await ctx.audioWorklet.addModule(new URL("./worklet.js", import.meta.url));
    if (ctx !== this.ctx) return;
    this.node = new AudioWorkletNode(ctx, "stem-mixer", { numberOfInputs: 0, outputChannelCount: [2] }); this.node.connect(ctx.destination);
    this.node.port.onmessage = ({ data }) => data.ask ? this.link?.postMessage(data.ask) : "engine" in data ? (this.tunable = data.engine, this.say("engine")) : this.hear(data);
    this.arm();
    const { port1, port2 } = new MessageChannel(); await this.store.call("connect", { port: port2 }, [port2]);
    if (this.relay) this.pass(port1); else this.node.port.postMessage({ store: port1 }, [port1]);
    if (!this.playing) this.doze();
  }
  /* 키·템포 엔진. 받지 못했으면 다음에 키나 템포를 바꿀 때 다시 받음. 엔진이 안 되는 기기면 tunable이 false */
  arm() {
    const port = this.node?.port; if (!port) return;
    (this.wasm ??= fetch(new URL("./stretch.wasm", import.meta.url)).then(r => { if (!r.ok) throw new Error(r.status); return r.arrayBuffer(); })).then(b => port.postMessage({ engine: b }), () => { this.wasm = null; });
  }
  pass(port) { this.link = port; port.onmessage = ({ data }) => this.node?.port.postMessage({ chunk: data }, [data.data.buffer]); }
  /* 저장소와 소리 쪽이 바로 이어지지 않으면 여기를 거치게 함 */
  async detour() {
    this.relay = true; const { port1, port2 } = new MessageChannel(); await this.store.call("connect", { port: port2 }, [port2]);
    this.pass(port1); this.send({ relay: true });
  }
  send(m) { this.node?.port.postMessage(m); }

  /* on: 이어서 틀 곡. 기기에는 계속 재생 중으로 두어, 화면이 꺼져 있어도 다음 곡으로 넘어감 */
  async open(song, on = false, { key = 0, tempo = 1 } = {}, at = 0) {
    if (on) { this.send({ play: false }); this.begin(); } else this.pause();
    this.song = song; this.key = key; this.tempo = tempo; this.time = at; this.loop = null; this.levels = song.names.map(() => 0);
    await this.attach();
  }
  async attach() {
    const { song } = this, gen = ++this.gen, tracks = song.names.length;
    await this.store.call("open", { song: song.id, gen, tracks });
    if (gen !== this.gen) return;
    this.send({ tune: { key: this.key, tempo: this.tempo }, load: { gen, tracks, frames: song.frames, at: Math.round(this.time * RATE), fixed: song.names.map(keepsKey) }, set: this.params ?? undefined, loop: frames(this.loop) });
  }
  close() { this.pause(); this.gen++; this.song = null; this.send({ load: { gen: this.gen, tracks: 0, frames: 0 } }); }

  /* 누른 순간에 불러야 iPhone에서 소리가 켜짐 */
  play() { if (this.song) { this.begin(); this.send({ play: true }); } }
  begin() {
    clearTimeout(this.rest); this.playing = true; this.moved = this.waited = performance.now(); this.ctx.resume().catch(() => {}); this.tag.play().catch(() => {});
    clearInterval(this.watch); this.watch = setInterval(() => this.check(), 1000);
  }
  pause() {
    this.playing = false; clearInterval(this.watch); this.tag.pause(); this.send({ play: false }); this.doze();
  }
  /* 소리를 안 낼 때는 소리 장치를 꺼 둠 */
  doze() { clearTimeout(this.rest); this.rest = setTimeout(() => this.playing || this.ctx?.suspend().catch(() => {}), 600); }
  seek(s) { this.time = Math.max(0, Math.min(this.song.frames / RATE - .05, s)); this.asked = performance.now(); this.send({ seek: this.time * RATE }); this.say("move"); }
  /* 지금 귀에 들리는 자리. 기기가 소리를 늦게 내는 만큼(블루투스면 더) 뺌 */
  get ear() { return Math.max(0, this.time - (this.playing ? Math.min(.5, this.ctx?.outputLatency || 0) * this.tempo : 0)); }
  setLoop(loop) { this.loop = loop && { ...loop }; this.send({ loop: frames(this.loop) }); }
  /* 키는 반음, 템포는 배 */
  tune(key, tempo) { this.key = key; this.tempo = tempo; if (!this.wasm) this.arm(); this.send({ tune: { key, tempo } }); this.say("move"); }
  set(params) { this.params = params; this.send({ set: params }); }

  hear(m) {
    if (m.gen !== this.gen) return;
    this.levels = m.levels; this.starved = m.starved; this.peak = m.peak; this.top = Math.max(this.top, m.top); this.stalled = m.stalled;
    if (!m.stalled) this.waited = performance.now();
    const at = m.pos / RATE; if (at !== this.last || m.stalled) this.moved = performance.now(); this.last = at;
    if (this.playing && performance.now() - (this.asked ?? 0) > 120) { const back = at < this.time - .3; this.time = at; if (back) this.say("move"); } // 구간 처음으로 돌아감
    if (m.ended) { this.time = 0; if (this.after?.()) return; this.pause(); this.say("change"); } // after: 다음 곡이 있으면 틀고 true
  }
  /* 전화나 화면 잠금 뒤에 소리가 돌아오지 않으면 소리 장치를 새로 엶 */
  async check() {
    if (this.playing && !document.hidden && this.stalled && !this.relay && performance.now() - this.waited > 1500) return this.detour();
    if (!this.playing || document.hidden || performance.now() - this.moved < 2500) return;
    this.moved = performance.now(); this.tries = (this.tries ?? 0) + 1;
    if (this.tries % 2) { this.ctx.resume().catch(() => {}); return; }
    const old = this.ctx; this.node?.disconnect(); /* 지난번에 새로 열지 못했으면 node가 없음 */ this.node = null; await this.start(); old.close().catch(() => {}); await this.attach(); if (this.playing) this.play();
  }
}
const frames = loop => loop && { a: loop.a * RATE, b: loop.b * RATE };
