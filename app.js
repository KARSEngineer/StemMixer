import { Player, RATE, Store, gain, strip } from "./player.js";
import { BUCKET, ImportError, allSongs, bring, dropSong, plan, saveSong, FULL, sourceOf } from "./library.js";
import { allowed, filesUnder, remember, remembered, songsInside } from "./folder.js";

const $ = id => document.getElementById(id);
const make = (tag, cls = "", text = "") => { const el = document.createElement(tag); if (cls) el.className = cls; if (text) el.textContent = text; return el; };
const store = new Store(), player = new Player(store);
let songs = [], song = null;                       // song.mix: 이 곡의 지금 믹스, 저장한 믹스, 반복 구간
let tracks = [], mix = "same", custom = null, saved = [], loop = { on: false, a: null, b: null }, length = 0;
let naming = false, openAt = -1, shown = null, rows = [];

/* 막대 위치(0~1)와 dB: 4분의 3이 0dB, 끝이 +12dB */
const toDb = x => x <= 0 ? -Infinity : x < .75 ? -48 * (1 - x / .75) ** 1.35 : (x - .75) / .25 * 12;
const fromDb = d => d === -Infinity ? 0 : d >= 0 ? .75 + Math.min(d, 12) / 48 : Math.max(0, .75 * (1 - (-d / 48) ** (1 / 1.35)));
const dbText = d => d < -47 ? "-∞" : `${d > 0 ? "+" : ""}${Math.round(d * 2) / 2 || 0} dB`;
const clock = s => `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, "0")}`;
const size = bytes => bytes >= 1e9 ? `${(bytes / 1e9).toFixed(1)}GB` : `${Math.max(1, Math.round(bytes / 1e6))}MB`;
const heard = t => !t.mute && (t.solo || !tracks.some(o => o.solo));
const copy = list => list.map(t => ({ ...t }));
const fresh = name => ({ name, vol: 0, pan: 0, low: 0, mid: 0, high: 0, mute: false, solo: false });

/* ---- 믹스 ---- */
const MIXES = { same: ["모두 같게", () => tracks.forEach(t => Object.assign(t, { vol: 0, mute: false, solo: false }))] };
function choose(id) {
  if (MIXES[id]) MIXES[id][1](); else tracks = copy(id === "custom" ? custom : saved[id].tracks);
  mix = id; mixed();
}
function changed() { custom = copy(tracks); mix = "custom"; mixed(); }
function mixed() { listen(); paint(); keep(); }
function listen() { if (!host.open) player.set({ tracks: tracks.map(t => strip(t, heard(t))), main: { l: 1, r: 1 }, limit: .97, out: 1 }); }
let later = 0;
function keep() { clearTimeout(later); later = setTimeout(keepNow, 300); }
function keepNow() { clearTimeout(later); if (!song) return; song.mix = { tracks: copy(tracks), id: mix, custom, saved, loop: { ...loop } }; saveSong(song).catch(() => {}); }

function makeSlide({ cls = "", label, get, set, reset, text, tap }) {
  const el = make("div", `slide ${cls}`); el.tabIndex = 0; el.setAttribute("role", "slider"); el.setAttribute("aria-label", label); el.setAttribute("aria-valuemin", 0); el.setAttribute("aria-valuemax", 100);
  const center = reset === .5, fill = make("div", "in"); el.append(fill);
  const move = x => { set(Math.max(0, Math.min(1, x))); changed(); };
  let from = null, lastTap = 0;
  el.addEventListener("pointerdown", e => { from = { x: e.clientX, v: get(), moved: false }; el.setPointerCapture(e.pointerId); });
  el.addEventListener("pointermove", e => {
    if (!from) return;
    const d = e.clientX - from.x;
    if (!from.moved && Math.abs(d) < 5) return;
    if (!from.moved) { from.moved = true; from.x = e.clientX; return; }
    let v = from.v + d / el.clientWidth; if (Math.abs(v - reset) < .016) v = reset; move(v);
  });
  el.addEventListener("pointerup", e => {
    if (from && !from.moved) { const twice = e.timeStamp - lastTap < 330; lastTap = twice ? 0 : e.timeStamp; tap?.(); if (twice) move(reset); }
    from = null;
  });
  el.addEventListener("pointercancel", () => from = null);
  el.addEventListener("keydown", e => {
    const step = { ArrowUp: .02, ArrowRight: .02, ArrowDown: -.02, ArrowLeft: -.02 }[e.key];
    if (step) { e.preventDefault(); e.stopPropagation(); move(get() + step); } else if (e.key === "Enter" && tap) tap();
  });
  el.paint = () => {
    const v = get();
    fill.style.left = center ? `${Math.min(v, .5) * 100}%` : 0; fill.style.width = `${(center ? Math.abs(v - .5) : v) * 100}%`;
    el.setAttribute("aria-valuenow", Math.round(v * 100)); el.setAttribute("aria-valuetext", text());
  };
  return el;
}
const DOWN = '<svg width="12" height="12" viewBox="0 0 14 14" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="m3 5 4 4 4-4"/></svg>';
const FINE = [
  ["좌우", t => (t.pan + 1) / 2, (t, x) => t.pan = x * 2 - 1, t => Math.abs(t.pan) < .03 ? "가운데" : `${t.pan < 0 ? "왼쪽" : "오른쪽"} ${Math.round(Math.abs(t.pan) * 100)}`],
  ...[["저음", "low"], ["중음", "mid"], ["고음", "high"]].map(([n, k]) => [n, t => (t[k] + 12) / 24, (t, x) => t[k] = Math.round(x * 48 - 24) / 2, t => `${t[k] > 0 ? "+" : ""}${t[k]} dB`]),
];
function buildTracks() {
  rows = tracks.map(({ name }, i) => {
    const row = make("div", "t");
    const main = makeSlide({
      cls: "main", label: `${name} 볼륨`, reset: .75, get: () => fromDb(tracks[i].vol), set: x => tracks[i].vol = toDb(x), text: () => dbText(tracks[i].vol),
      tap: () => { openAt = openAt === i ? -1 : i; paint(); },
    });
    const db = make("span", "db"), value = make("span"); db.append(value); db.insertAdjacentHTML("beforeend", DOWN);
    row.live = make("i", "live"); main.append(make("i", "zero"), row.live, make("span", "nm", name), db);
    const toggle = (key, letter, label) => {
      const b = make("button", `sm ${letter.toLowerCase()}`, letter); b.setAttribute("aria-label", `${name} ${label}`);
      b.onclick = () => { tracks[i][key] = !tracks[i][key]; changed(); }; return b;
    };
    const solo = toggle("solo", "S", "솔로"), mute = toggle("mute", "M", "음소거"), more = make("div", "more");
    const fine = FINE.map(([n, get, set, text]) => {
      const box = make("div", "fine"), out = make("output"), s = makeSlide({ label: `${name} ${n}`, reset: .5, get: () => get(tracks[i]), set: x => set(tracks[i], x), text: () => text(tracks[i]) });
      box.append(make("span", "", n), out, s); more.append(box); return () => { s.paint(); out.textContent = text(tracks[i]); };
    });
    row.append(main, solo, mute, more); row.shown = 0;
    row.paint = () => {
      const t = tracks[i];
      row.classList.toggle("quiet", !heard(t)); row.classList.toggle("open", openAt === i);
      main.paint(); value.textContent = dbText(t.vol); main.setAttribute("aria-expanded", openAt === i);
      solo.setAttribute("aria-pressed", t.solo); mute.setAttribute("aria-pressed", t.mute);
      more.hidden = openAt !== i; if (openAt === i) fine.forEach(f => f());
    };
    return row;
  });
  $("tracks").replaceChildren(...rows); $("tracks").classList.toggle("roomy", tracks.length <= 8); $("tracks").classList.toggle("few", tracks.length <= 4); $("tracks").scrollTop = 0;
  sizeRows();
}
/* 화면에 다 들어가면 줄을 키워서 채우고, 안 들어가면 46px로 두고 넘겨 봄 */
function sizeRows() {
  const wide = $("phone").classList.contains("wide"), n = Math.max(1, wide && tracks.length > 4 ? Math.ceil(tracks.length / 2) : tracks.length);
  const each = Math.floor(($("tracks").clientHeight - 12 - (n - 1) * 8) / n);
  $("tracks").style.setProperty("--tall", `${each >= 44 ? Math.min(each, wide ? 60 : 74) : 46}px`);
}

function paintChips() {
  const chip = (id, name) => { const b = make("button", "chip", name); b.setAttribute("aria-pressed", mix === id); b.onclick = () => choose(id); return b; };
  const all = Object.entries(MIXES).map(([id, [name]]) => chip(id, name)), box = $("chips");
  if (custom) all.push(chip("custom", "직접 조절"));
  saved.forEach((s, i) => all.push(chip(i, s.name)));
  if (naming) {
    const name = make("input", "chip name"); name.value = `믹스 ${saved.length + 1}`; name.maxLength = 20; name.enterKeyHint = "done"; name.setAttribute("aria-label", "믹스 이름");
    const done = ok => { if (!naming) return; naming = false; if (ok && name.value.trim()) { saved.push({ name: name.value.trim(), tracks: copy(tracks) }); mix = saved.length - 1; custom = null; } paint(); keep(); };
    name.onkeydown = e => { e.stopPropagation(); if (e.isComposing) return; if (e.key === "Enter") done(true); if (e.key === "Escape") done(false); }; name.onblur = () => done(true);
    all.push(name); box.replaceChildren(...all); name.focus(); name.select(); box.scrollLeft = 9999; return;
  }
  if (mix === "custom") { const b = make("button", "chip add", "이름 붙여 저장"); b.onclick = () => { naming = true; paintChips(); }; all.push(b); }
  if (saved[mix]) { const b = make("button", "chip add", "이 믹스 지우기"); b.onclick = () => { custom = copy(tracks); saved.splice(mix, 1); mix = "custom"; paint(); keep(); }; all.push(b); }
  const at = box.scrollLeft; box.replaceChildren(...all); box.scrollLeft = at;
  const on = box.querySelector("[aria-pressed=true]"), last = on?.nextElementSibling ?? on;
  if (on && shown !== mix) { box.scrollLeft = Math.max(0, last.offsetLeft + last.offsetWidth - box.offsetLeft - box.clientWidth + 16); shown = mix; }
}

/* ---- 화면 그리기 ---- */
const PAUSE = '<svg width="27" height="27" viewBox="0 0 24 24" fill="currentColor"><rect x="5" y="3.5" width="5" height="17" rx="1.2"/><rect x="14" y="3.5" width="5" height="17" rx="1.2"/></svg>';
const PLAY = '<svg width="27" height="27" viewBox="0 0 24 24" fill="currentColor"><path d="M7 3.9v16.2a1 1 0 0 0 1.5.86l13.4-8.1a1 1 0 0 0 0-1.72L8.5 3.04A1 1 0 0 0 7 3.9Z"/></svg>';
let face = null;
function paint() {
  if (!song) return;
  if (!naming) paintChips();
  rows.forEach(r => r.paint());
  $("loop").setAttribute("aria-pressed", loop.on); $("firstname").textContent = loop.on ? "구간 처음" : "처음";
  $("lp").textContent = loop.on ? `${clock(loop.a)}~${clock(loop.b)} 반복` : "";
  if (face !== player.playing) { face = player.playing; $("go").innerHTML = face ? PAUSE : PLAY; $("go").setAttribute("aria-label", face ? "멈춤" : "재생"); }
  bars = null; draw();
}

/* 파형: 지금 들리는 트랙을 더한 크기 */
let bars = null, colors = null;
function shape(w) {
  const n = Math.max(1, Math.floor((w - 2) / 4)), all = song.peaks, count = Math.ceil(song.frames / BUCKET), g = tracks.map(t => heard(t) ? gain(t.vol) : 0);
  const sum = scale => Array.from({ length: n }, (_, k) => {
    const a = Math.floor(k / n * count), b = Math.max(a + 1, Math.floor((k + 1) / n * count)); let top = 0;
    for (let i = a; i < b; i++) { let e = 0; for (let t = 0; t < all.length; t++) { const v = (all[t][i] ?? 0) * scale(t); e += v * v; } if (e > top) top = e; }
    return Math.sqrt(top);
  });
  if (song.norm?.n !== n) Object.defineProperty(song, "norm", { value: { n, top: Math.max(1, ...sum(() => 1)) }, configurable: true, enumerable: false });
  return sum(t => g[t]).map(v => Math.min(1, v / song.norm.top));
}
function draw() {
  if (!song) return;
  $("now").textContent = clock(player.time); $("len").textContent = clock(length);
  const cv = $("cv"), w = cv.clientWidth, h = cv.clientHeight, k = Math.min(3, devicePixelRatio || 1); if (!w) return;
  if (cv.width !== Math.round(w * k) || cv.height !== Math.round(h * k)) { cv.width = Math.round(w * k); cv.height = Math.round(h * k); bars = null; }
  bars ??= shape(w);
  if (!colors) { const css = getComputedStyle(document.body); colors = Object.fromEntries(["live", "wave", "loop", "loop-edge", "ink"].map(n => [n, css.getPropertyValue(`--${n}`).trim()])); }
  const g = cv.getContext("2d"), X = t => t / length * w, time = player.time;
  g.setTransform(k, 0, 0, k, 0, 0); g.clearRect(0, 0, w, h);
  const box = (x, y, a, b, r, c) => { g.fillStyle = c; g.beginPath(); g.roundRect ? g.roundRect(x, y, a, b, r) : g.rect(x, y, a, b); g.fill(); };
  if (loop.on) box(X(loop.a), 0, X(loop.b - loop.a), h, 4, colors.loop);
  bars.forEach((v, i) => { const x = 1 + i * 4, tall = Math.max(2, v * (h - 8)); box(x, (h - tall) / 2, 2.6, tall, 1.3, x < X(time) ? colors.live : colors.wave); });
  if (loop.on) for (const t of [loop.a, loop.b]) { box(X(t) - 1, 0, 2, h, 0, colors["loop-edge"]); box(X(t) - 5, h / 2 - 11, 10, 22, 5, colors["loop-edge"]); }
  box(Math.min(w - 2, X(time) - 1), 0, 2, h, 0, colors.ink);
}
let drawn = -1;
function frame() {
  if (song && !host.open && $("list").hidden) {
    if (drawn !== player.time) { drawn = player.time; draw(); }
    rows.forEach((r, i) => {
      const now = player.playing && heard(tracks[i]) ? Math.min(1, Math.sqrt((player.levels[i] ?? 0) * gain(tracks[i].vol))) : 0, v = Math.max(now, r.shown * .86);
      if (Math.abs(v - r.shown) > .002 || (v === 0) !== (r.shown === 0)) r.live.style.transform = `scaleX(${v < .004 ? 0 : v})`;
      r.shown = v < .004 ? 0 : v;
    });
  }
  requestAnimationFrame(frame);
}

/* ---- 재생 ---- */
let lock = null;
async function awake() { try { if (player.playing && !document.hidden) lock ??= await navigator.wakeLock?.request("screen"); else { const l = lock; lock = null; await l?.release(); } } catch { lock = null; } }
function play(on = !player.playing) {
  if (!song) return;
  on ? player.play() : player.pause(); played();
}
function played() { paint(); awake(); outside(); }

/* 잠금 화면과 알림에 보이는 재생 상태 */
const session = navigator.mediaSession; let telling = 0;
function outside() {
  if (!session) return; session.playbackState = !song ? "none" : player.playing ? "playing" : "paused";
  clearTimeout(telling); telling = setTimeout(() => { try { session.setPositionState(song ? { duration: length, playbackRate: 1, position: Math.max(0, Math.min(length, player.time)) } : undefined); } catch { /* 이 브라우저에는 없음 */ } }, 150);
}
player.addEventListener("move", outside);
const go = s => { if (song) { player.seek(s); draw(); } };
player.addEventListener("change", () => { played(); host.window?.paint?.(); });
document.addEventListener("visibilitychange", () => { if (document.hidden) keepNow(); else if (player.playing) player.ctx.resume().catch(() => {}); lock = null; awake(); });
addEventListener("pagehide", keepNow);
$("go").onclick = () => play();
$("back").onclick = () => go(player.time - 5);
$("fwd").onclick = () => go(player.time + 5);
$("first").onclick = () => go(loop.on ? loop.a : 0);
$("loop").onclick = () => {
  if (loop.on) loop.on = false;
  else { if (loop.a === null || player.time < loop.a || player.time > loop.b) { loop.a = Math.max(0, Math.min(player.time, length - 20)); loop.b = Math.min(length, loop.a + 20); } loop.on = true; }
  relooped();
};
function relooped() { player.setLoop(loop.on ? loop : null); paint(); keep(); }
let hold = null;
const at = e => { const b = $("wave").getBoundingClientRect(); return Math.max(0, Math.min(length, (e.clientX - b.left) / b.width * length)); };
const least = () => Math.min(1, length / 2);
function drag(e) { const t = at(e); if (hold === "a") loop.a = Math.max(0, Math.min(t, loop.b - least())); else if (hold === "b") loop.b = Math.min(length, Math.max(t, loop.a + least())); else return go(t); paint(); }
$("wave").addEventListener("pointerdown", e => {
  if (!song) return;
  const px = t => Math.abs(at(e) - t) / length * $("wave").clientWidth, a = px(loop.a), b = px(loop.b);
  hold = loop.on && Math.min(a, b) < 18 ? (a < b ? "a" : "b") : "time"; $("wave").setPointerCapture(e.pointerId); if (hold === "time") drag(e);
});
$("wave").addEventListener("pointermove", e => hold && drag(e));
for (const type of ["pointerup", "pointercancel"]) $("wave").addEventListener(type, () => { if (hold && hold !== "time") relooped(); hold = null; });
addEventListener("keydown", e => {
  if (!song || host.open || !$("list").hidden || !$("settings").hidden || e.target.tagName === "INPUT") return;
  if (e.key === " " && e.target.tagName !== "BUTTON") { e.preventDefault(); play(); }
  if (e.target.getAttribute("role") !== "slider") { if (e.key === "ArrowLeft") go(player.time - 5); if (e.key === "ArrowRight") go(player.time + 5); }
});
if (session) for (const [name, act] of [["play", () => play(true)], ["pause", () => play(false)], ["stop", () => play(false)], ["seekbackward", () => go(player.time - 5)], ["seekforward", () => go(player.time + 5)], ["seekto", e => go(e.seekTime)]]) try { session.setActionHandler(name, e => { act(e); host.window?.paint?.(); }); } catch { /* 이 브라우저에는 없음 */ }

/* ---- 곡 ---- */
async function openSong(next) {
  if (next === song) { $("list").hidden = true; return; }
  if (song) keepNow();
  try { await player.open(next); } catch (e) {
    song = null; player.close(); showList(); if (e.name === "NotFoundError") { delete next.source; delete next.from; saveSong(next); }
    return toast(e.name === "NotFoundError" ? "저장해 둔 소리가 없어졌어요. 파일을 다시 열어 주세요." : e.name === "NoModificationAllowedError" ? "다른 창에서 이 곡을 열고 있어요. 그 창을 닫고 다시 눌러 주세요." : `곡을 열지 못했어요. ${e.message}`);
  }
  song = next; length = song.frames / RATE; const m = song.mix;
  tracks = song.names.map((name, i) => ({ ...fresh(name), ...m?.tracks[i], name })); mix = m?.id ?? "same"; custom = m?.custom ?? null; saved = m?.saved ?? []; loop = m?.loop ? { ...m.loop } : { on: false, a: null, b: null };
  naming = false; openAt = -1; shown = null; localStorage.last = song.id;
  $("title").textContent = song.title; $("list").hidden = true; $("app").style.visibility = "";
  buildTracks(); listen(); player.setLoop(loop.on ? loop : null); paint();
  if (session && window.MediaMetadata) session.metadata = new MediaMetadata({ title: song.title, artist: "StemMixer", artwork: [192, 512].map(n => ({ src: `icons/icon-${n}.png`, sizes: `${n}x${n}`, type: "image/png" })) });
  outside();
}
let editing = null; // { id, what: "menu" | "name" | "drop" }
function showList() { editing = null; paintSongs(); $("list").hidden = false; if (performance.now() - scanned > 5000) scan(); }
function paintSongs(quiet = false) {
  $("listback").hidden = !song; $("app").style.visibility = song ? "" : "hidden";
  const edit = (s, what) => () => { editing = what && { id: s.id, what }; paintSongs(); };
  const button = (text, act, cls) => { const b = make("button", cls, text); b.onclick = act; return b; };
  $("songs").replaceChildren(...songs.map(s => {
    const li = make("li", s === song ? "now" : ""), pick = make("button", "pick"), more = make("button", "ic"), mine = editing?.id === s.id ? editing.what : null;
    pick.append(make("b", "", s.title), make("span", "", `${s.names.length}트랙, ${clock(s.frames / RATE)}, ${size(s.bytes)}`)); pick.onclick = () => openSong(s);
    more.setAttribute("aria-label", `${s.title} 더 보기`); more.setAttribute("aria-expanded", !!mine); more.onclick = edit(s, mine ? null : "menu");
    more.innerHTML = '<svg width="20" height="20" viewBox="0 0 20 20" fill="currentColor"><circle cx="4" cy="10" r="1.8"/><circle cx="10" cy="10" r="1.8"/><circle cx="16" cy="10" r="1.8"/></svg>';
    li.append(pick, more); if (!mine) return li;
    const act = make("div", "act"); li.append(act);
    if (mine === "menu") act.append(button("제목 바꾸기", edit(s, "name")), button("지우기", edit(s, "drop")));
    if (mine === "drop") act.append(make("p", "", "소리와 저장한 믹스를 지울까요?"), button("취소", edit(s, null)), button("지우기", () => remove(s), "del"));
    if (mine === "name") {
      const name = make("input"); name.value = s.title; name.enterKeyHint = "done"; name.setAttribute("aria-label", "곡 제목");
      const done = () => { const v = name.value.trim(); if (v) { s.title = v; saveSong(s); if (s === song) $("title").textContent = v; } editing = null; paintSongs(); };
      name.onkeydown = e => { if (!e.isComposing && e.key === "Enter") done(); if (e.key === "Escape") edit(s, null)(); };
      act.append(name, button("저장", done, "go2")); queueMicrotask(() => name.focus());
    }
    return li;
  }));
  if (!songs.length && !folder?.songs) $("songs").append(make("li", "empty", "아직 곡이 없어요. 한 곡의 파트별 파일을 모두 고르거나, 음원이 든 폴더를 열어 주세요. 여러 곡이 섞여 있어도 이름을 보고 곡마다 나눠요."));
  $("songs").append(...folderRows());
  if (!busy && !quiet) hint("MP3, WAV, FLAC, M4A 파일이나 ZIP. 한 곡에 1~16트랙이에요.");
}
async function remove(s) {
  if (s === song) { player.close(); song = null; delete localStorage.last; }
  songs = songs.filter(x => x !== s); editing = null; paintSongs();
  await dropSong(s.id); await store.call("remove", { song: s.id }).catch(() => {});
}

/* ---- 파일 열기 ---- */
let busy = false;
function hint(text, bad = false) { $("openhint").textContent = text; $("openhint").classList.toggle("bad", bad); }
const STOP = new Error("stop"); let stopping = false;
function setBusy(on) { busy = on; stopping = false; $("openfile").hidden = $("openfolder").hidden = on; $("stopopen").hidden = !on; $("stopopen").disabled = false; }
$("stopopen").onclick = () => { stopping = true; $("stopopen").disabled = true; hint("멈추고 있어요."); };
const openFiles = files => files.length && bringAll(() => plan(files));
async function bringAll(what) {
  if (busy) return toast("곡을 여는 중이에요. 다 열린 뒤에 다시 눌러 주세요.");
  setBusy(true); showList(); hint("파일을 확인하고 있어요."); const bad = [], left = []; let last = null, count = 0, same = 0, stopped = false;
  try {
    const found = await what(); navigator.storage.persist?.().catch(() => {});
    for (const [n, s] of found.entries()) {
      if (s.dropped.length) left.push(`${s.title}: ${s.dropped.join(", ")}`);
      const source = sourceOf(s.tracks), twin = songs.find(x => s.from && x.from === s.from || x.source && x.source === source); if (twin) { last = twin; same++; continue; } // 폴더를 다시 열면 새로 생긴 곡만
      const where = found.length > 1 ? `${n + 1}/${found.length}곡 ` : "";
      try {
        const next = await bring(store, s, (t, all) => { if (stopping) throw STOP; hint(`${where}${s.title} 불러오는 중 (트랙 ${t + 1}/${all})`); }); count++;
        const old = songs.find(x => x.title === next.title && x.names.join("\n") === next.names.join("\n"));
        if (old) { if (old === song) keepNow(); next.mix = old.mix; next.p16 = old.p16; next.added = old.added; next.from ??= old.from; await saveSong(next); songs[songs.indexOf(old)] = next; if (old === song) { player.close(); song = null; } await dropSong(old.id); await store.call("remove", { song: old.id }).catch(() => {}); }
        else songs.push(next);
        last = next; paintSongs();
      } catch (e) {
        if (e === STOP) { stopped = true; break; }
        bad.push(`${s.title}: ${e instanceof ImportError ? e.message : e.name === "NotFoundError" || e.name === "NotAllowedError" ? "파일을 읽을 수 없어요. 폴더나 파일을 다시 골라 주세요." : `열지 못했어요. ${e.message}`}`);
        if (e.message === FULL) break; // 다음 곡도 마찬가지
      }
    }
  } catch (e) { bad.push(e.message); }
  setBusy(false); paintSongs();
  if (bad.length) hint(bad.join("\n"), true); else if (stopped) hint(count ? `그만 열었어요. ${count}곡은 목록에 있어요.` : "그만 열었어요."); else if (count + same === 1) await openSong(last); else if (same) hint(count ? `새로 연 곡은 ${count}개예요. 이미 있던 ${same}곡은 그대로 뒀어요.` : `${same}곡 모두 이미 목록에 있어요.`);
  if (left.length) toast(`다른 파트와 소리가 겹치는 파일은 뺐어요. ${left.join(" / ")}`);
}
const picked = input => { const files = [...input.files].map(file => ({ path: file.webkitRelativePath || file.name, file })); input.value = ""; return files; };
$("openfile").onclick = () => $("files").click();
$("files").onchange = () => openFiles(picked($("files")));

/* ---- 폴더 연결: 곡 이름만 보여 주고, 누르면 불러옴 ---- */
let folder = null, scanned = 0; // { name, handle?, songs: null | [] }  songs가 null이면 다시 허락받아야 함
$("openfolder").onclick = async () => {
  if (!window.showDirectoryPicker) return $("folder").click(); // iPhone 등: 앱을 닫으면 다시 골라야 함
  let handle; try { handle = await showDirectoryPicker({ id: "stems", mode: "read" }); } catch (e) { return e.name === "AbortError" ? null : toast("이 폴더는 열 수 없어요. 다른 폴더를 골라 주세요."); }
  folder = { name: handle.name, handle, songs: null }; remember(handle); await scan(true);
};
$("folder").onchange = () => { const files = picked($("folder")); if (files.length) { folder = { name: files[0].path.split("/")[0], songs: songsInside(files) }; found(); } };
async function scan(first = false, ask = first) {
  const f = folder; if (!f?.handle || busy) return;
  try {
    if (!await allowed(f.handle, ask)) { f.songs = null; return paintSongs(); }
    if (first) hint("폴더를 살펴보고 있어요."); const list = songsInside(await filesUnder(f.handle)); if (folder !== f) return; f.songs = list; scanned = performance.now();
  } catch (e) { if (folder === f) { folder = null; remember(null); paintSongs(); hint(`'${f.name}' 폴더를 읽지 못했어요. 옮기거나 지웠다면 다시 골라 주세요.`, true); } return; }
  if (first) found(); else if (!$("list").hidden && !editing) paintSongs();
}
function found() {
  const left = folder.songs.filter(s => !mine(s)); paintSongs();
  if (!folder.songs.length) { hint("이 폴더에는 열 수 있는 음원이 없어요. 다른 폴더를 골라 주세요.", true); folder = null; remember(null); return paintSongs(true); }
  if (folder.songs.length === 1 && left.length) return bringFar(left);
  hint(left.length ? "들을 곡을 누르면 불러와요." : "이 폴더의 곡은 모두 불러왔어요."); $("songs").querySelector(".folder")?.scrollIntoView({ block: "start" });
}
const mine = s => songs.find(x => x.from ? x.from === s.from || s.zip && x.from.startsWith(`${s.from}/`) : !s.zip && x.title === s.title && x.names.join("\n") === s.tracks.map(t => t.name).join("\n"));
const bringFar = list => bringAll(async () => (await Promise.all(list.map(async s => s.zip ? (await plan([s.zip])).map((x, i, all) => ({ ...x, from: all.length > 1 ? `${s.from}/${x.title}` : s.from })) : [s]))).flat());
function folderRows() {
  if (!folder) return [];
  const head = make("li", "folder"), far = folder.songs?.filter(s => !mine(s)) ?? [], rows = [head], off = make("button", "ic");
  head.append(make("b", "", folder.name)); const act = (text, go) => { const b = make("button", "small", text); b.onclick = go; head.append(b); };
  if (!folder.songs) act("다시 연결", () => scan(true)); else if (far.length > 1) act("모두 불러오기", () => bringFar(far));
  off.setAttribute("aria-label", `${folder.name} 폴더 연결 끊기`); off.innerHTML = '<svg width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><path d="m3 3 10 10M13 3 3 13"/></svg>'; off.onclick = () => { folder = null; remember(null); paintSongs(); }; head.append(off);
  if (folder.songs && !far.length) rows.push(make("li", "none", "이 폴더의 곡은 모두 불러왔어요."));
  let dir = folder.name;
  for (const s of far) {
    if (s.dir !== dir) { dir = s.dir; rows.push(make("li", "sub", dir.split("/").slice(1).join(" / ") || folder.name)); }
    const li = make("li", "far"), pick = make("button", "pick"); pick.append(make("b", "", s.title), make("span", "", s.zip ? "누르면 불러와요" : `${s.tracks.length}트랙, 누르면 불러와요`)); pick.onclick = () => bringFar([s]); li.append(pick); rows.push(li);
  }
  return rows;
}
async function walk(entry, path = "") {
  if (entry.isFile) return [{ path: path + entry.name, file: await new Promise((y, n) => entry.file(y, n)) }];
  const reader = entry.createReader(), all = [];
  for (;;) { const some = await new Promise((y, n) => reader.readEntries(y, n)); if (!some.length) break; all.push(...some); }
  return (await Promise.all(all.map(e => walk(e, `${path}${entry.name}/`)))).flat();
}
let over = 0;
addEventListener("dragenter", e => { e.preventDefault(); over++; $("phone").classList.add("drop"); });
addEventListener("dragleave", () => { if (--over <= 0) { over = 0; $("phone").classList.remove("drop"); } });
addEventListener("dragover", e => e.preventDefault());
addEventListener("drop", async e => {
  e.preventDefault(); over = 0; $("phone").classList.remove("drop");
  const entries = [...e.dataTransfer.items].map(i => i.webkitGetAsEntry?.()).filter(Boolean); openFiles((await Promise.all(entries.map(x => walk(x)))).flat());
});

/* ---- 설정, 알림, 화면 방향 ---- */
let toasting = 0;
function toast(text) { $("toast").textContent = text; $("toast").hidden = false; clearTimeout(toasting); toasting = setTimeout(() => $("toast").hidden = true, 5000); }
$("song").onclick = showList; $("listback").onclick = () => $("list").hidden = true;
$("setback").onclick = () => $("settings").hidden = true;
$("setgo").onclick = async () => {
  $("settings").hidden = false; showVersion(); const e = await navigator.storage.estimate?.() ?? {}, used = songs.reduce((n, s) => n + s.bytes, 0);
  $("space").textContent = `곡 ${songs.length}개가 ${used ? size(used) : "0MB"}를 쓰고 있어요.${e.quota ? ` 이 앱은 ${size(Math.max(0, e.quota - e.usage))}까지 더 쓸 수 있어요.` : ""} 곡은 이 기기에만 저장되고, 곡 목록의 ⋯에서 지울 수 있어요.`;
};
function setTheme(dark) {
  document.body.className = dark ? "dark" : ""; $("darkset").setAttribute("aria-checked", dark); localStorage.dark = dark ? 1 : ""; colors = null;
  document.querySelector("meta[name=theme-color]").content = dark ? "#141416" : "#F7F8F9"; draw();
}
$("darkset").onclick = () => setTheme(!document.body.classList.contains("dark"));
function layout() {
  if (document.activeElement?.tagName === "INPUT" && innerWidth === layout.w) return; // 자판이 올라온 것
  layout.w = innerWidth; $("phone").classList.toggle("wide", innerWidth > innerHeight); sizeRows(); placeP16(); paint();
}
addEventListener("resize", layout);

/* ---- P16 연습: 늘 가로. 휴대폰이 세로로 잠겨 있으면 화면을 돌려서 그림 ---- */
const host = window.p16host = {
  open: false, player, RATE, BUCKET, strip,
  get song() { return song; }, get loop() { return loop; }, get dark() { return document.body.classList.contains("dark"); },
  relooped, play, save(state) { song.p16 = state; keep(); }, exit() { showP16(false); }, side: 0,
};
function showP16(on) {
  document.querySelector(".p16")?.remove(); host.open = on; host.window = null; $("app").style.visibility = on ? "hidden" : "";
  if (on) { const f = make("iframe", "p16"); f.title = "P16 연습"; f.src = "p16.html"; $("phone").append(f); placeP16(); f.onload = () => f.contentWindow.focus(); }
  else { listen(); paint(); }
}
function placeP16() {
  const f = document.querySelector(".p16"); if (!f) return;
  const css = getComputedStyle($("inset")), tall = innerHeight > innerWidth, w = tall ? innerHeight : innerWidth, h = tall ? innerWidth : innerHeight;
  host.side = Math.max(...["Top", "Right", "Bottom", "Left"].map(s => parseFloat(css[`padding${s}`]) || 0));
  f.style.width = `${w}px`; f.style.height = `${h}px`; f.style.transform = tall ? "rotate(90deg) translateY(-100%)" : "";
}
$("p16go").onclick = () => showP16(true);

/* ---- 시작 ---- */
if (localStorage.dark) setTheme(true);
async function begin() {
  layout();
  if (!isSecureContext || !window.AudioWorkletNode || !navigator.storage?.getDirectory) { $("app").style.visibility = "hidden"; $("openfile").disabled = true; return hint("이 브라우저에서는 쓸 수 없어요. iPhone은 iOS 17 이상의 Safari, Android와 PC는 최신 Chrome에서 열어 주세요.", true); }
  songs = (await allSongs()).sort((a, b) => a.added - b.added); paintSongs();
  await player.start(); requestAnimationFrame(frame);
  remembered().then(handle => { if (handle && !folder) { folder = { name: handle.name, handle, songs: null }; if (!$("list").hidden) paintSongs(); return scan(); } });
  store.call("tidy", { keep: songs.map(s => s.id) }).catch(() => {});
  const last = songs.find(s => s.id === localStorage.last); if (last) await openSong(last);
}
const ready = begin(); ready.catch(e => hint(`시작하지 못했어요. ${e.message}`, true));
window.stemmixer = { player, ready, openFiles, get song() { return song; }, get songs() { return songs; }, get tracks() { return tracks; } }; // 시험용

/* ---- 새 버전: 뒤에서 받아 두고, 버튼을 누르면 바꿈 ---- */
const sw = "serviceWorker" in navigator && (location.hostname !== "localhost" || location.search.includes("sw")) ? navigator.serviceWorker : null;
let reg = null, updating = false;
const waiting = () => sw?.controller && reg?.waiting;
function showUpdate(text) {
  for (const b of document.querySelectorAll(".update")) { b.hidden = !waiting() && !updating; b.disabled = updating; }
  $("updatetext").textContent = text ?? (updating ? "업데이트하는 중" : waiting() ? "업데이트" : reg?.installing && sw.controller ? "새 버전을 받는 중" : "새 버전 확인");
}
async function update() {
  if (busy) return toast("곡을 여는 중이에요. 다 열린 뒤에 눌러 주세요.");
  const next = waiting(); if (!next) return;
  updating = true; showUpdate(); keepNow(); if (song) await saveSong(song).catch(() => {});
  sw.addEventListener("controllerchange", () => { sessionStorage.updated = 1; location.reload(); }, { once: true }); next.postMessage("update");
}
function showVersion() {
  showUpdate(); if (!sw?.controller) return;
  const { port1, port2 } = new MessageChannel(); port1.onmessage = e => $("version").textContent = `버전 ${e.data}. 업데이트해도 곡과 믹스는 그대로 있어요.`; sw.controller.postMessage("version", [port2]);
}
const watch = () => {
  const w = reg.installing; showUpdate(); w?.addEventListener("statechange", () => {
    const early = w.state === "redundant" && !waiting() && !updating; // 방금 올려서 옛 파일이 섞여 옴
    showUpdate(early ? "새 버전이 올라오는 중이에요. 1분쯤 뒤 다시 확인해요." : undefined); if (early) setTimeout(() => reg.update().catch(() => {}), 60000);
  });
};
if (sw) sw.register("sw.js").then(r => { reg = r; $("about").hidden = false; reg.addEventListener("updatefound", watch); watch(); }).catch(() => {});
document.addEventListener("visibilitychange", () => { if (!document.hidden) reg?.update().catch(() => {}); });
for (const b of document.querySelectorAll(".update")) b.onclick = update;
$("updateset").onclick = async () => {
  if (waiting()) return update();
  showUpdate("확인하는 중"); try { await reg.update(); showUpdate(reg.installing || waiting() ? undefined : "최신 버전이에요"); } catch { showUpdate("확인하지 못했어요. 인터넷에 연결한 뒤 눌러 주세요."); }
};
if (sessionStorage.updated) { delete sessionStorage.updated; toast("새 버전으로 바뀌었어요."); }
