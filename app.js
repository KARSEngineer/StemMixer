import { Player, RATE, Store, gain, strip } from "./player.js";
import { BUCKET, ImportError, allSongs, bring, dropSong, plan, saveSong, FULL, sourceOf } from "./library.js";
import { allowed, filesUnder, remember, remembered, songsInside } from "./folder.js";
import { TAG, VERSION } from "./version.js";
import { KINDS, isZip, natural, partOf } from "./names.js";
import { catchUp, dirOf, follow, readLists, shelves, swap, writeLists } from "./lists.js";
import { FOUND } from "./analyze.js";
import { evening, guess, loudness } from "./level.js";
import { MoveError, baseOf, filled, pack, pair, songOf, unpack, wear } from "./move.js";

const $ = id => document.getElementById(id);
const make = (tag, cls = "", text = "") => { const el = document.createElement(tag); if (cls) el.className = cls; if (text) el.textContent = text; return el; };
const store = new Store(), player = new Player(store);
let songs = [], song = null;                       // song.mix: 이 곡의 지금 믹스, 저장한 믹스, 반복 구간
let tracks = [], mix = "same", custom = null, saved = [], loop = { on: false, a: null, b: null }, tone = { key: 0, tempo: 1 }, length = 0;
let naming = false, openAt = -1, shown = null, rows = [];

/* 막대 위치(0~1)와 dB: 4분의 3이 0dB, 끝이 +12dB */
const toDb = x => x <= 0 ? -Infinity : x < .75 ? -48 * (1 - x / .75) ** 1.35 : (x - .75) / .25 * 12;
const fromDb = d => d === -Infinity ? 0 : d >= 0 ? .75 + Math.min(d, 12) / 48 : Math.max(0, .75 * (1 - (-d / 48) ** (1 / 1.35)));
const dbText = d => d < -47 ? "-∞" : `${d > 0 ? "+" : ""}${Math.round(d * 2) / 2 || 0} dB`;
const clock = s => `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, "0")}`;
const tenths = s => { const n = Math.round(s * 10); return `${Math.floor(n / 600)}:${String(Math.floor(n / 10) % 60).padStart(2, "0")}.${n % 10}`; };
const size = bytes => bytes >= 1e9 ? `${(bytes / 1e9).toFixed(1)}GB` : `${Math.max(1, Math.round(bytes / 1e6))}MB`;
const heard = t => !t.mute && (t.solo || !tracks.some(o => o.solo));
const copy = list => list.map(t => ({ ...t }));
const fresh = name => ({ name, vol: 0, pan: 0, low: 0, mid: 0, high: 0, mute: false, solo: false });

/* ---- 믹스 ---- */
const level = pick => tracks.forEach(t => Object.assign(t, { vol: pick(t), mute: false, solo: false }));
const MIXES = { same: ["모두 같게", () => level(() => 0)], base: ["기본 볼륨", () => level(t => base[partOf(t.name)] ?? 0)] };
/* 설정에서 고르는 파트별 dB. 0인 파트는 넣지 않음. 믹스가 '기본 볼륨'인 곡은 바꾼 값을 따라감 */
let base = {}; try { base = baseOf(JSON.parse(localStorage.base ?? "{}")); } catch { /* 처음부터 */ }
const based = () => Object.keys(base).length > 0;
function choose(id) {
  if (MIXES[id]) MIXES[id][1](); else tracks = copy(id === "custom" ? custom : saved[id].tracks);
  mix = id; mixed();
}
function changed() { custom = copy(tracks); mix = "custom"; mixed(); }
function mixed() { listen(); paint(); keep(); }
function listen() {
  const set = tracks.map(t => strip(t, heard(t))), now = JSON.stringify(set); if (now !== sounding) { sounding = now; due = performance.now() + 250; } boost = even ? 10 ** (evening(loudOf(set)) / 20) : 1;
  if (!host.open) player.set({ tracks: set.map(s => ({ ...s, l: s.l * boost, r: s.r * boost })), main: { l: 1, r: 1 }, limit: .97, out: 1 }); if (sent !== `${now} ${boost}`) { sent = `${now} ${boost}`; top = 0; settling = performance.now() + 400; paintPeak(); }
}
let later = 0;
function keep() { clearTimeout(later); later = setTimeout(keepNow, 300); }
function keepNow() { clearTimeout(later); if (!song) return; mark(); song.mix = { tracks: copy(tracks), id: mix, custom, saved, loop: { ...loop, on: loop.on || parked }, ...tone, ...tilt && { tilt } }; saveSong(song).catch(() => {}); }

function makeSlide({ cls = "", label, get, set, reset, text, tap, done = changed }) {
  const el = make("div", `slide ${cls}`); el.tabIndex = 0; el.setAttribute("role", "slider"); el.setAttribute("aria-label", label); el.setAttribute("aria-valuemin", 0); el.setAttribute("aria-valuemax", 100);
  const center = reset === .5, fill = make("div", "in"); el.append(fill);
  const move = x => { set(Math.max(0, Math.min(1, x))); done(); };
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
  $("tracks").replaceChildren(...rows); $("tracks").classList.toggle("roomy", tracks.length <= 8); $("tracks").scrollTop = 0;
  sizeRows();
}
/* 화면에 다 들어가면 줄을 키워서 채우고, 안 들어가면 46px로 두고 넘겨 봄. 가로에서 한 줄로 다 안 들어가면 두 줄로 */
function sizeRows() {
  const box = $("tracks"), land = innerWidth > innerHeight, each = columns => { const n = Math.max(1, Math.ceil(tracks.length / columns)); return Math.floor((box.clientHeight - 12 - (n - 1) * 8) / n); };
  const two = land && tracks.length > 1 && each(1) < 44, tall = each(two ? 2 : 1); box.classList.toggle("two", two);
  box.style.setProperty("--tall", `${tall >= 44 ? Math.min(tall, docked() ? 84 : land ? 60 : 74) : 46}px`);
}

function paintChips() {
  const chip = (id, name) => { const b = make("button", "chip", name); b.setAttribute("aria-pressed", mix === id); b.onclick = () => choose(id); return b; };
  const all = Object.entries(MIXES).filter(([id]) => id !== "base" || based()).map(([id, [name]]) => chip(id, name)), box = $("chips");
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

/* ---- 전체 크기 ---- */
/* 노멀라이즈(even)는 모든 곡에 함께: 지금 들리는 믹스가 TARGET이 되게 모든 트랙을 똑같이(boost) 키우거나 줄임.
   sizes: 곡마다 한 번 재 둔 값. 이것으로 볼륨이나 솔로를 바꿔도 바로 맞춤. tilt: 음색을 바꿔서 달라진 크기(dB).
   peaks: 지금 믹스를 끝까지 섞어 본 최고점(boost 전). 믹스가 바뀌면 다시 구함(due). top: 재생하면서 들은 최고점(키와 템포를 바꾸면 조금 다름) */
let even = !!localStorage.even, sizes = null, boost = 1, tilt = 0, peaks = null, sounding = "", sent = "", due = 0, top = 0, settling = 0;
const OVER = 10 ** (.05 / 20), inDb = v => 20 * Math.log10(v), toned = set => set.some(s => (s.l || s.r) && (s.low || s.mid || s.high)); // 넘은 것은 +0.1 dB로 보일 때부터
const rough = set => sizes ? loudness(sizes, set) : guess(song.peaks, set), loudOf = set => { const v = rough(set); return v === null ? null : v + (toned(set) ? tilt : 0); };
/* 재는 일은 다른 작업 스레드에서. 안 되면 null */
const gauge = { worker: null, waiting: new Map(), turn: 0 };
function ask(op, s, more) {
  if (!gauge.worker) {
    const end = () => { for (const yes of gauge.waiting.values()) yes(null); gauge.waiting.clear(); gauge.worker = null; }, w = gauge.worker = new Worker(new URL("./level-worker.js", import.meta.url), { type: "module" });
    w.onmessage = ({ data }) => { gauge.waiting.get(data.turn)?.(data.value ?? null); gauge.waiting.delete(data.turn); }; w.onerror = e => { e.preventDefault(); w.terminate(); end(); };
  }
  return new Promise(yes => { const turn = ++gauge.turn; gauge.waiting.set(turn, yes); gauge.worker.postMessage({ op, turn, id: s?.id, tracks: s?.names.length, frames: s?.frames, ...more }); });
}
const strips = () => tracks.map(t => strip(t, heard(t)));
async function gaugeNow() { const s = song, got = await ask("measure", s); measured.add(s.id); if (s !== song || !got || sizes) return; sizes = got; if (toned(strips())) due = 1; listen(); paint(); tend(); }
async function survey() {
  const s = song, now = sounding, set = strips(); due = 0; const got = await ask("scan", s, { strips: set }); if (!got || s !== song || now !== sounding) return;
  peaks = got.peaks; peaks.most = peaks.reduce((a, b) => Math.max(a, b), 0); const was = tilt; tilt = got.lufs === undefined || got.lufs === null ? 0 : Math.round((got.lufs - (rough(set) ?? got.lufs)) * 100) / 100; if (tilt !== was) { listen(); keep(); } bars = null; draw(); paintPeak();
}
/* 다른 곡도 미리 재 둠: 곡이 바뀔 때 처음부터 맞는 크기로 나오게. 다음 곡부터 */
const measured = new Set(); let tending = false;
const tidyGauge = async () => { if ("even" in localStorage) for (const id of await ask("keep", null, { ids: songs.map(s => s.id) }) ?? []) measured.add(id); }; // 지운 곡의 값은 버림. 한 번도 안 켠 기기에는 값이 없음
async function tend() {
  if (tending) return; tending = true;
  while (even && !studying && !busy) { const s = [song && follow(order(), song, 1, true), ...songs].find(s => s && !measured.has(s.id)); if (!s) break; await ask("measure", s); measured.add(s.id); }
  tending = false;
}
const highest = () => Math.max(top, peaks ? peaks.most * boost : 0);
function paintPeak() {
  const v = highest(), over = v > OVER, text = v > 1e-4 ? `${over ? "+" : ""}${(Math.round(inDb(v) * 10) / 10 || 0).toFixed(1)}` : "–", b = $("most"); $("even").setAttribute("aria-pressed", even); b.lastChild.textContent = v > 1e-4 ? `${text} dB` : text; b.classList.toggle("over", over); b.classList.toggle("stale", !!due || !peaks);
  b.setAttribute("aria-label", v > 1e-4 ? `피크 ${text} dB${over ? ", 0 dB를 넘어요" : ""}` : "피크");
}
$("even").onclick = () => { even = !even; localStorage.even = even ? 1 : ""; if (even && !sizes) gaugeNow(); listen(); paint(); toast(even ? "곡마다 소리 크기를 비슷하게 맞춰요. 트랙 볼륨은 트랙끼리의 균형만 바꿔요." : "노멀라이즈를 껐어요."); };
$("most").onclick = () => {
  const v = highest(), db = inDb(v); if (!(v > 1e-4)) return toast("지금 믹스에서 나는 소리가 없어요."); if (v <= OVER) return toast(`가장 큰 곳이 ${(Math.round(db * 10) / 10 || 0).toFixed(1)} dB이에요. 0 dB를 넘지 않아서 찢어지지 않아요.`);
  let n = 0, last = -99; peaks?.forEach((p, i) => { if (p * boost > OVER) { if (i - last > RATE / BUCKET) n++; last = i; } }); const could = !even && evening(loudOf(strips())) < -.5;
  toast(`${n ? `0 dB를 넘는 곳이 ${n}군데 있어요. 파형 위에 표시했어요.` : "0 dB를 넘었어요."} 넘는 만큼만 눌러서 찢어지지 않게 내보내요. ${could ? "노멀라이즈를 켜거나 볼륨을 낮추면 줄어요." : even ? "" : "볼륨을 낮추면 줄어요."}`.trim());
};
/* 막대: -48 ~ +6dB. 가장 큰 곳은 1초쯤 남겨 둠 */
const scale = v => Math.max(0, Math.min(1, (inDb(v) + 48) / 54)); let lamp = 0, crest = { x: 0, at: 0 };
function paintMeter() {
  const v = player.playing ? player.top : 0, now = performance.now(); player.top = 0; if (v > top && now > settling) { top = v; if (v > (peaks ? peaks.most * boost : 0)) paintPeak(); }
  const x = Math.max(scale(v), lamp - .03, 0); if (x !== lamp) { lamp = x; $("dark").style.transform = `scaleX(${1 - x})`; }
  if (x >= crest.x || now - crest.at > 1200) { if (x !== crest.x) { $("hold").style.left = `${x * 100}%`; $("hold").style.opacity = x ? 1 : 0; } crest = { x, at: now }; }
}

/* ---- 키와 템포: 곡마다 따로. song.info: 직접 적은 원래 키(root 0~11, minor)와 bpm, song.found: 소리에서 알아낸 것(구간별) ---- */
const KEYS = 12, SLOW = .5, FAST = 1.5, signed = n => `${n > 0 ? "+" : ""}${n}`, percent = () => `${Math.round(tone.tempo * 100)}%`;
const FLAT = ["C", "Db", "D", "Eb", "E", "F", "Gb", "G", "Ab", "A", "Bb", "B"], SHARP = ["C", "C#", "D", "D#", "E", "F", "F#", "G", "G#", "A", "A#", "B"], toneNames = minor => (localStorage.sharp ? SHARP : FLAT).map(n => minor ? `${n}m` : n); // 설정에서 고름. 기본은 b
/* 지금 자리의 값. 그 구간이 불명확하면 분명한 구간 가운데 가장 긴 것 */
const here = (list, k) => { const clear = (list ?? []).filter(s => s[k] !== undefined); return clear.find(s => player.time >= s.start && player.time < s.end) ?? clear.sort((a, b) => b.end - b.start - (a.end - a.start))[0]; };
const round = bpm => Math.abs(bpm - Math.round(bpm)) < .3 ? Math.round(bpm) : Math.round(bpm * 10) / 10; // StemSplitter와 같은 표기
const heardIn = s => { const k = here(s.found?.key, "root"), t = here(s.found?.tempo, "bpm"); return { ...k && { root: k.root, minor: k.minor }, ...t && { bpm: round(t.bpm) } }; };
/* 적은 것이 먼저, 없으면 알아낸 것 */
const info = () => { const all = filled(song?.info, song ? heardIn(song) : {}); return all.root === undefined && song?.info?.minor ? { ...all, minor: true } : all; }, keyName = (up = 0) => info().root === undefined ? "" : toneNames(info().minor)[(info().root + up + 24) % 12];
const bpmNow = () => Math.round(info().bpm * tone.tempo * 10) / 10, inBpm = () => !!info().bpm && localStorage.unit !== "percent";
/* 템포를 이 BPM으로. 원래 BPM에 소수가 있어도 가까우면 원래 빠르기로 */
const toBpm = to => setTone({ tempo: Math.abs(to - info().bpm) < .5 ? 1 : to / info().bpm });
const nudge = way => inBpm() ? toBpm(way > 0 ? Math.floor(bpmNow()) + 1 : Math.ceil(bpmNow()) - 1) : setTone({ tempo: Math.round(tone.tempo * 100 + way) / 100 });
const tempoText = () => !inBpm() ? percent() : tone.tempo === 1 ? `${info().bpm} BPM` : `${info().bpm} → ${bpmNow()}`;
const tempo = makeSlide({ label: "템포", reset: .5, get: () => tone.tempo - SLOW, set: x => x === .5 ? setTone({ tempo: 1 }) : inBpm() ? toBpm(Math.round((SLOW + x) * info().bpm)) : setTone({ tempo: Math.round((SLOW + x) * 100) / 100 }), text: tempoText, done: () => {} }); tempo.append(make("b")); $("slower").after(tempo);
function setTone({ key = tone.key, tempo = tone.tempo }) {
  tone = { key: Math.max(-KEYS, Math.min(KEYS, key)), tempo: Math.max(SLOW, Math.min(FAST, Math.round(tempo * 1e4) / 1e4)) }; player.tune(tone.key, tone.tempo); paintTone(); keep();
}
function paintTone() {
  const { key } = tone, off = player.tunable === false, was = keyName(), { bpm } = info(), changed = key !== 0 || tone.tempo !== 1, keys = was && key ? `${was} → ${keyName(key)}` : was, unit = inBpm();
  const now = [keys || key && `키 ${signed(key)}`, unit || bpm && tone.tempo === 1 ? `${bpmNow()} BPM` : tone.tempo !== 1 && percent()].filter(Boolean);
  const open = !$("tune").hidden, all = now.join(" · "); $("tunego").textContent = !open && (all || studying && studying === song && "분석 중") || "키·템포"; $("tunego").setAttribute("aria-label", ["키·템포", all].filter(Boolean).join(", ")); $("tunego").setAttribute("aria-pressed", changed); $("tunego").setAttribute("aria-expanded", open); // 펼치면 바로 아래에 나오므로 짧게
  $("keynow").replaceChildren(keys || signed(key), ...keys && key ? [make("small", "", signed(key))] : []); tempo.paint(); tempo.lastChild.textContent = tempoText();
  $("infotext").textContent = was || bpm ? `원래 ${[was, bpm && `${bpm} BPM`].filter(Boolean).join(" · ")}` : studying && studying === song ? "키·BPM 알아내는 중" : "원래 키·BPM 적기"; $("aspercent").setAttribute("aria-pressed", !unit); $("asbpm").setAttribute("aria-pressed", unit);
  $("slower").setAttribute("aria-label", `템포 ${unit ? "1 BPM" : "1%"} 느리게`); $("faster").setAttribute("aria-label", `템포 ${unit ? "1 BPM" : "1%"} 빠르게`);
  $("keydown").disabled = off || key === -KEYS; $("keyup").disabled = off || key === KEYS; $("slower").disabled = off || tone.tempo === SLOW; $("faster").disabled = off || tone.tempo === FAST; $("tunereset").disabled = !changed;
}
$("aspercent").onclick = () => { localStorage.unit = "percent"; paintTone(); };
$("asbpm").onclick = () => { localStorage.unit = "bpm"; paintTone(); if (!info().bpm) { showInfo(); $("bpm").focus(); } };
/* 원래 키와 BPM 적기 */
function tell(more) { song.info = { ...song.info, ...more }; for (const k in song.info) if (song.info[k] === undefined) delete song.info[k]; paintInfo(); paintTone(); keep(); }
function paintInfo() {
  const { root, minor = false } = info(), own = song.info ?? {}, auto = heardIn(song); $("bpm").placeholder = auto.bpm ?? "예: 120"; $("infofrom").textContent = studying === song ? "소리에서 키와 BPM을 알아내고 있어요. 직접 적어도 돼요." : auto.root === undefined && !auto.bpm ? "소리만으로는 알 수 없었어요. 적어 두면 이 곡에 저장돼요." : "소리를 분석한 값이에요. 다르면 고쳐 주세요. 고친 값은 이 곡에 저장돼요."; $("infotitle").textContent = song.title; $("major").setAttribute("aria-pressed", !minor); $("minor").setAttribute("aria-pressed", minor);
  $("roots").replaceChildren(...toneNames(minor).map((n, i) => { const b = make("button", "chip", n); b.setAttribute("aria-pressed", root === i); b.onclick = () => tell(own.root === i ? { root: undefined, minor: undefined } : { root: i, minor: minor || undefined }); return b; }));
}
function showInfo() { paintInfo(); $("bpm").value = song.info?.bpm ?? ""; $("bpmsay").textContent = ""; $("info").hidden = false; steps(); }
$("infogo").onclick = showInfo; $("infoback").onclick = () => up(); $("major").onclick = () => tell({ root: info().root, minor: undefined }); $("minor").onclick = () => tell({ root: info().root, minor: true });
$("bpm").oninput = () => {
  const text = $("bpm").value.trim().replace(",", "."), n = Math.round(Number(text) * 10) / 10, ok = n >= 20 && n <= 400;
  $("bpmsay").textContent = text && !ok && (text.length > 2 || !(Number(text) > 0)) ? "20부터 400까지의 숫자로 적어 주세요." : ""; tell({ bpm: ok ? n : undefined });
};
$("bpm").onkeydown = e => { e.stopPropagation(); if (e.key === "Enter") $("bpm").blur(); };
/* 소리에서 키와 BPM 알아내기: 뒤에서 한 곡씩. 지금 곡이 먼저이고, 불러오는 동안에는 지금 곡만 */
let studying = null, scholar = null; const failed = new Set(), unknown = s => s.found?.v !== FOUND && !failed.has(s.id);
function study() {
  if (studying && studying !== song && song && unknown(song)) { scholar.terminate(); scholar = studying = null; } // 듣는 곡부터
  if (studying) return; const s = song && unknown(song) ? song : busy ? null : songs.find(unknown); if (!s) { scholar?.terminate(); scholar = null; tend(); return; }
  if (!scholar) { scholar = new Worker(new URL("./analyze-worker.js", import.meta.url), { type: "module" }); scholar.onmessage = ({ data }) => studied(data); scholar.onerror = e => { e.preventDefault(); scholar.terminate(); scholar = null; studied({ error: e.message }); }; }
  studying = s; scholar.postMessage({ id: s.id, names: s.names, frames: s.frames, powers: s.peaks.map(p => p.reduce((n, v) => n + v * v, 0)) }); if (s === song) paintTone();
}
function studied({ id = studying?.id, found }) {
  if (!studying || id !== studying.id) return; const s = studying; studying = null; if (!found) failed.add(s.id); else if (songs.includes(s)) { s.found = found; saveSong(s).catch(() => {}); }
  if (s === song) { paintTone(); if (!$("info").hidden) paintInfo(); } study();
}
let part = ""; // 지금 구간의 값. 바뀌면 다시 그림
function followPart() { const { root, minor, bpm } = heardIn(song), now = `${root} ${minor} ${bpm}`; if (now !== part) { part = now; paintTone(); if (!$("info").hidden) paintInfo(); } }
function showTune(on) { $("tune").hidden = !on; $("app").classList.toggle("tuning", on); localStorage.tune = on ? 1 : ""; paintTone(); sizeRows(); }
$("tunego").onclick = () => { showTune($("tune").hidden); if (player.tunable === false) toast("이 기기에서는 키와 템포를 바꿀 수 없어요. 브라우저를 최신 버전으로 업데이트해 보세요."); };
$("tunereset").onclick = () => setTone({ key: 0, tempo: 1 });
player.addEventListener("engine", () => paintTone());
/* 누르고 있으면 이어서 바뀜. act에는 몇 번째 이어진 것인지 넘김(한 번 누르면 0) */
function steady(id, act) {
  let wait = 0, n = 0; const b = $(id), stop = () => clearTimeout(wait), more = () => { act(++n); if (!b.disabled) wait = setTimeout(more, 110); };
  b.onpointerdown = () => { stop(); n = 0; wait = setTimeout(more, 450); }; for (const type of ["pointerup", "pointerleave", "pointercancel"]) b.addEventListener(type, stop);
  b.oncontextmenu = e => e.preventDefault(); b.onclick = () => { stop(); if (!n) act(0); n = 0; };
}
steady("keydown", () => setTone({ key: tone.key - 1 })); steady("keyup", () => setTone({ key: tone.key + 1 })); steady("slower", () => nudge(-1)); steady("faster", () => nudge(1));

/* ---- 화면 그리기 ---- */
const PAUSE = '<svg width="27" height="27" viewBox="0 0 24 24" fill="currentColor"><rect x="5" y="3.5" width="5" height="17" rx="1.2"/><rect x="14" y="3.5" width="5" height="17" rx="1.2"/></svg>';
const PLAY = '<svg width="27" height="27" viewBox="0 0 24 24" fill="currentColor"><path d="M7 3.9v16.2a1 1 0 0 0 1.5.86l13.4-8.1a1 1 0 0 0 0-1.72L8.5 3.04A1 1 0 0 0 7 3.9Z"/></svg>';
let face = null;
const REPEAT = { "": "반복 안 함", one: "한 곡 반복", all: "목록 반복" }; let repeat = localStorage.repeat in REPEAT ? localStorage.repeat : "";
function paint() {
  if (!song) return;
  if (!naming) paintChips();
  rows.forEach(r => r.paint());
  $("loop").setAttribute("aria-pressed", loop.on); $("repeat").setAttribute("aria-pressed", repeat !== ""); $("repeatname").textContent = REPEAT[repeat]; $("once").style.display = repeat === "one" ? "" : "none";
  if ($("cut").hidden === loop.on) { $("cut").hidden = !loop.on; sizeRows(); }
  $("lp").textContent = loop.on ? `${(loop.b - loop.a).toFixed(1)}초 반복` : ""; if (loop.on) { $("atime").textContent = tenths(loop.a); $("btime").textContent = tenths(loop.b); }
  if (face !== player.playing) { face = player.playing; for (const b of [$("go"), $("minigo")]) { b.innerHTML = face ? PAUSE : PLAY; b.setAttribute("aria-label", face ? "멈춤" : "재생"); } }
  bars = null; draw();
}

/* 파형: 지금 들리는 트랙을 더한 크기 */
let bars = null, hot = [], colors = null; // hot: 0dB를 넘는 칸
function shape(w) {
  const n = Math.max(1, Math.floor((w - 2) / 4)), all = song.peaks, count = Math.ceil(song.frames / BUCKET), g = tracks.map(t => heard(t) ? gain(t.vol) : 0);
  const sum = scale => Array.from({ length: n }, (_, k) => {
    const a = Math.floor(k / n * count), b = Math.max(a + 1, Math.floor((k + 1) / n * count)); let top = 0;
    for (let i = a; i < b; i++) { let e = 0; for (let t = 0; t < all.length; t++) { const v = (all[t][i] ?? 0) * scale(t); e += v * v; } if (e > top) top = e; }
    return Math.sqrt(top);
  });
  if (song.norm?.n !== n) Object.defineProperty(song, "norm", { value: { n, top: Math.max(1, ...sum(() => 1)) }, configurable: true, enumerable: false });
  hot = Array.from({ length: n }, (_, k) => { for (let i = Math.floor(k / n * count), b = Math.max(i + 1, Math.floor((k + 1) / n * count)); peaks && i < b; i++) if (peaks[i] * boost > OVER) return true; return false; });
  return sum(t => g[t]).map(v => Math.min(1, v / song.norm.top));
}
function draw() {
  if (!song) return;
  $("now").textContent = clock(player.time); $("len").textContent = clock(length);
  const cv = $("cv"), w = cv.clientWidth, h = cv.clientHeight, k = Math.min(3, devicePixelRatio || 1); if (!w) return;
  if (cv.width !== Math.round(w * k) || cv.height !== Math.round(h * k)) { cv.width = Math.round(w * k); cv.height = Math.round(h * k); bars = null; }
  bars ??= shape(w);
  if (!colors) { const css = getComputedStyle(document.body); colors = Object.fromEntries(["live", "wave", "loop", "loop-edge", "ink", "clip"].map(n => [n, css.getPropertyValue(`--${n}`).trim()])); }
  const g = cv.getContext("2d"), X = t => t / length * w, time = player.time;
  g.setTransform(k, 0, 0, k, 0, 0); g.clearRect(0, 0, w, h);
  const box = (x, y, a, b, r, c) => { g.fillStyle = c; g.beginPath(); g.roundRect ? g.roundRect(x, y, a, b, r) : g.rect(x, y, a, b); g.fill(); };
  if (loop.on) box(X(loop.a), 0, X(loop.b - loop.a), h, 4, colors.loop);
  bars.forEach((v, i) => { const x = 1 + i * 4, tall = Math.max(2, v * (h - 8)); box(x, (h - tall) / 2, 2.6, tall, 1.3, x < X(time) ? colors.live : colors.wave); if (hot[i]) box(x - .7, 0, 4, 5, 0, colors.clip); });
  if (loop.on) for (const t of [loop.a, loop.b]) { box(X(t) - 1, 0, 2, h, 0, colors["loop-edge"]); box(X(t) - 5, h / 2 - 11, 10, 22, 5, colors["loop-edge"]); }
  box(Math.min(w - 2, X(time) - 1), 0, 2, h, 0, colors.ink);
}
let drawn = "";
function paintMini() {
  const text = `${clock(player.time)} / ${clock(length)}`; $("miniat").style.transform = `scaleX(${Math.min(1, player.time / length)})`; if ($("minitime").textContent !== text) $("minitime").textContent = text;
}
/* 재생 중에는 1초에 30번, 목록이 덮고 있거나 멈춰 있으면 4번. 화면이 꺼지면 requestAnimationFrame이 멈춰서 쉼 */
function frame() {
  if (song && !host.open && covered()) paintMini();
  if (song && !host.open && !covered()) {
    const spot = `${Math.floor(player.time)} ${Math.round(player.time / length * $("cv").width)}`; if (drawn !== spot) { drawn = spot; draw(); followPart(); } // 재생선이 한 칸이라도 움직였을 때만
    if (due && performance.now() > due) survey(); paintMeter();
    rows.forEach((r, i) => {
      const now = player.playing && heard(tracks[i]) ? Math.min(1, Math.sqrt((player.levels[i] ?? 0) * gain(tracks[i].vol))) : 0, v = Math.max(now, r.shown * .74);
      if (Math.abs(v - r.shown) > .002 || (v === 0) !== (r.shown === 0)) r.live.style.transform = `scaleX(${v < .004 ? 0 : v})`;
      r.shown = v < .004 ? 0 : v;
    });
  }
  const moving = !host.open && !covered() && (player.playing || lamp || rows.some(r => r.shown)); setTimeout(() => requestAnimationFrame(frame), moving ? 24 : 240);
}

/* ---- 재생 ---- */
/* 화면 켜 두기. 기기의 답을 기다리는 동안 멈췄으면 바로 놓아 줌 */
let lock = null, asking = false;
const lit = () => (player.playing && !localStorage.sleep || busy) && !document.hidden;
async function awake() {
  if (lit() && !lock && !asking) { asking = true; try { lock = await navigator.wakeLock?.request("screen") ?? null; } catch { lock = null; } asking = false; }
  if (!lit() && lock) { const l = lock; lock = null; l.release().catch(() => {}); }
}
function play(on = !player.playing) {
  if (!song) return;
  on ? player.play() : player.pause(); played();
}
function played() { paint(); awake(); outside(); steps(); }

/* 잠금 화면과 알림에 보이는 재생 상태 */
const session = navigator.mediaSession; let telling = 0;
function outside() {
  if (!session) return; session.playbackState = !song ? "none" : player.playing ? "playing" : "paused";
  clearTimeout(telling); telling = setTimeout(() => { try { session.setPositionState(song ? { duration: length, playbackRate: tone.tempo, position: Math.max(0, Math.min(length, player.time)) } : undefined); } catch { /* 이 브라우저에는 없음 */ } }, 150);
}
player.addEventListener("move", outside);
const go = s => { if (song) { player.seek(s); draw(); } };
player.addEventListener("change", () => { played(); host.window?.paint?.(); });
document.addEventListener("visibilitychange", () => { if (document.hidden) keepNow(); else if (player.playing) player.ctx.resume().catch(() => {}); lock = null; awake(); });
addEventListener("pagehide", keepNow);
$("go").onclick = () => play();
$("back").onclick = () => go(player.time - 5);
$("fwd").onclick = () => go(player.time + 5);
$("minigo").onclick = () => play();
/* 이전 곡은 3초 안에 한 번 더 눌렀을 때. 그 전에는 처음(구간)으로 */
const start = () => loop.on ? loop.a : 0;
function skip(step) {
  if (!song) return; const from = start(); if (step < 0 && player.time > from + 3) return go(from);
  const next = follow(order(), song, step, step > 0); if (!next || next === song) return go(from); openSong(next, player.playing, { passing: true });
}
$("prev").onclick = $("miniprev").onclick = () => skip(-1); $("next").onclick = $("mininext").onclick = () => skip(1);
$("repeat").onclick = () => { repeat = { "": "one", one: "all", all: "" }[repeat]; localStorage.repeat = repeat; paint(); };
player.after = () => {
  const next = repeat === "one" ? song : host.open ? null : follow(order(), song, 1, repeat === "all"); if (!next) return false;
  if (next === song) { player.play(); played(); } else openSong(next, true, { passing: true }); return true;
};
/* 구간 반복. 처음 누르면 지금 들리는 자리부터 20초 */
const strayed = () => player.time < loop.a || player.time >= loop.b;
$("loop").onclick = () => {
  if (loop.on) loop.on = false; else if (parked) { loop.on = true; if (strayed()) go(loop.a); } // 맞춰 둔 구간을 그대로
  else { if (loop.a === null || strayed()) { loop.a = Math.max(0, Math.min(player.ear, length - 20)); loop.b = Math.min(length, loop.a + 20); } loop.on = true; }
  relooped();
};
function relooped() { parked = false; player.setLoop(loop.on ? loop : null); paint(); keep(); }
/* 시작(a)이나 끝(b)을 옮김. push: 순서가 뒤집히면 다른 쪽도 같은 길이로 밀어냄 */
const least = () => Math.min(1, length / 2);
function edge(side, t, push = false) {
  const long = loop.b - loop.a, min = least();
  if (side === "a") { if (push && t > loop.b - min) loop.b = Math.min(length, t + long); loop.a = Math.max(0, Math.min(t, loop.b - min)); }
  else { if (push && t < loop.a + min) loop.a = Math.max(0, t - long); loop.b = Math.min(length, Math.max(t, loop.a + min)); }
}
/* 듣다가 누르면 그 자리로. −와 +는 0.1초씩(오래 누르면 0.5초씩) 옮기고, 손을 떼면 바뀐 곳을 들려줌: 시작은 처음부터, 끝은 2초 앞부터 */
$("ahere").onclick = () => { edge("a", player.ear, true); relooped(); };
$("bhere").onclick = () => { edge("b", player.ear, true); relooped(); go(loop.a); };
let settled = 0;
function tweak(side, way, n) {
  const now = loop; edge(side, Math.round((loop[side] + way * (n > 8 ? .5 : .1)) * 10) / 10); paint(); clearTimeout(settled);
  settled = setTimeout(() => { if (loop !== now || !loop.on) return; relooped(); if (player.playing) go(side === "a" ? loop.a : Math.max(loop.a, loop.b - 2)); else if (strayed()) go(loop.a); }, 300);
}
for (const side of ["a", "b"]) { steady(`${side}less`, n => tweak(side, -1, n)); steady(`${side}more`, n => tweak(side, 1, n)); }
let hold = null;
const at = e => { const b = $("wave").getBoundingClientRect(); return Math.max(0, Math.min(length, (e.clientX - b.left) / b.width * length)); };
function drag(e) { const t = at(e); if (hold === "time") return go(t); edge(hold, t); paint(); }
$("wave").addEventListener("pointerdown", e => {
  if (!song) return;
  const px = t => Math.abs(at(e) - t) / length * $("wave").clientWidth, a = px(loop.a), b = px(loop.b);
  hold = loop.on && Math.min(a, b) < 18 ? (a < b ? "a" : "b") : "time"; $("wave").setPointerCapture(e.pointerId); if (hold === "time") drag(e);
});
$("wave").addEventListener("pointermove", e => hold && drag(e));
for (const type of ["pointerup", "pointercancel"]) $("wave").addEventListener(type, () => { if (hold && hold !== "time") { relooped(); if (strayed()) go(loop.a); } hold = null; });
addEventListener("keydown", e => {
  if (!song || host.open || covered() || sheet() || e.altKey || e.ctrlKey || e.metaKey || e.target.tagName === "INPUT") return;
  if (e.key === " " && e.target.tagName !== "BUTTON") { e.preventDefault(); play(); }
  if (e.target.getAttribute("role") !== "slider") { if (e.key === "ArrowLeft") go(player.time - 5); if (e.key === "ArrowRight") go(player.time + 5); }
});
if (session) for (const [name, act] of [["play", () => play(true)], ["pause", () => play(false)], ["stop", () => play(false)], ["seekbackward", () => go(player.time - 5)], ["seekforward", () => go(player.time + 5)], ["seekto", e => go(e.seekTime)], ["previoustrack", () => skip(-1)], ["nexttrack", () => skip(1)]]) try { session.setActionHandler(name, e => { act(e); host.window?.paint?.(); }); } catch { /* 이 브라우저에는 없음 */ }

/* ---- 곡 ---- */
/* 듣던 자리: 앱이 꺼졌다 켜져도 이어 듣게 적어 둠 */
function mark() { if (song) localStorage.at = `${song.id} ${player.time.toFixed(1)}`; }
setInterval(() => player.playing && mark(), 5000);
function marked(s) { const [id, t] = (localStorage.at ?? "").split(" "); return id === s.id ? Number(t) : undefined; }
/* on: 바로 재생. passing: 목록에서 넘어온 곡. 구간 반복이 켜져 있으면 그 곡에서 멈춰 돌게 되므로 이번만 끔(parked).
   at: 시작할 자리. 없으면 처음이나 반복 구간의 처음. 열었으면 true */
let parked = false;
const within = (l, end) => !l || l.b <= end ? l : l.a < end - 1 ? { ...l, b: end } : null; // 더 짧은 파일로 다시 연 곡의 구간
async function openSong(next, on = false, { passing = false, at } = {}) {
  if (song) keepNow(); const kept = within(next.mix?.loop, next.frames / RATE), from = at < next.frames / RATE - 1 ? at : kept?.on && !passing ? kept.a : 0, ready = even && ask("measure", next, { only: true });
  try { await player.open(next, on, next.mix, from); } catch (e) {
    if (player.song !== next) return false; song = null; player.close(); played(); if (host.open) showP16(false); showList("songs"); if (e.name === "NotFoundError") { delete next.source; delete next.from; saveSong(next); }
    toast(e.name === "NotFoundError" ? "저장해 둔 소리가 없어졌어요. 파일을 다시 열어 주세요." : e.name === "NoModificationAllowedError" ? "다른 창에서 이 곡을 열고 있어요. 그 창을 닫고 다시 눌러 주세요." : `곡을 열지 못했어요. ${e.message}`); return false;
  }
  const known = ready && await Promise.race([ready, new Promise(yes => setTimeout(yes, 200))]); // 재 둔 값이 있으면 처음부터 맞는 크기로
  if (player.song !== next) return false; // 그사이 다른 곡을 누름
  song = next; sizes = known || null; peaks = null; sounding = sent = ""; tilt = next.mix?.tilt ?? 0; length = song.frames / RATE; const m = song.mix;
  tracks = song.names.map((name, i) => ({ ...fresh(name), ...m?.tracks[i], name })); mix = m?.id ?? "base"; if (mix === "base") { MIXES.base[1](); if (!based()) mix = "same"; } custom = m?.custom ?? null; saved = m?.saved ?? []; loop = kept ? { ...kept } : { on: false, a: null, b: null }; parked = passing && loop.on; if (parked) loop.on = false; tone = { key: m?.key ?? 0, tempo: m?.tempo ?? 1 };
  naming = false; openAt = -1; shown = null; localStorage.last = song.id; $("title").textContent = song.title;
  if (host.open) showP16(true); else $("app").style.visibility = "";
  buildTracks(); paintTone(); listen(); player.setLoop(loop.on ? loop : null); if (on && player.playing) player.play(); played(); where(); refresh(); if (even && !sizes) gaugeNow(); study(); return true;
}
async function playFrom(id, s) { setQueue(id); if (s === song ? (player.playing || play(true), true) : await openSong(s, true)) { hideList(); rise(); } }

/* ---- 곡과 재생목록 화면 ---- */
let lists = readLists(), queue = localStorage.queue ?? "";       // queue: 재생 중인 재생목록의 id. ""이면 모든 곡
let told = null, view = "songs", editing = null, picking = null, held = null; // view: "songs" | "lists" | 재생목록의 id
const listOf = id => lists.find(l => l.id === id), byId = id => songs.find(s => s.id === id);
/* 곡 화면의 순서(sorting)와 직접 정한 순서(hand). arranging: 순서 바꾸는 중 { open: 곡 순서를 바꾸는 폴더나 null }. undo: 정렬하기 전 */
let sorting = localStorage.sorting ?? "name", hand = { dirs: [], items: {} }, arranging = null, undo = null; try { hand = { ...hand, ...JSON.parse(localStorage.hand ?? "{}") }; } catch { /* 처음부터 */ }
const saveHand = () => { localStorage.hand = JSON.stringify(hand); }, entryOf = s => ({ title: s.title, dir: dirOf(s.from), spot: s.from ?? s.id, added: s.added, song: s });
const order = () => { const l = listOf(queue); return l ? l.items.map(byId).filter(Boolean) : shelves(songs.map(entryOf), { how: sorting, hand }).flatMap(x => x.entries.map(e => e.song)); }; // 화면에 보이는 순서
function saveLists() { writeLists(lists); where(); }
/* 재생목록과 고르는 중인 것에서 old를 next로. 바뀐 이름은 turned에 적어 둠(이미 그려 둔 줄은 옛 이름이라서) */
const turned = new Map();
function settle(old, ...next) { turned.set(old, next); for (const l of lists) l.items = swap(l.items, old, ...next); if (picking) picking.chosen = swap(picking.chosen, old, ...next); if (hand.items[""]?.includes(old)) { hand.items[""] = swap(hand.items[""], old, ...next); saveHand(); } saveLists(); }
function setQueue(id) { queue = id; localStorage.queue = id; where(); }
function where() {
  const l = listOf(queue), all = order(), at = all.indexOf(song); $("where").textContent = l && at >= 0 ? `${l.name} ${at + 1}/${all.length}` : ""; $("where").hidden = !(l && at >= 0); $("miniwhere").textContent = l && at >= 0 ? `${$("where").textContent}, ` : "";
  $("minititle").textContent = song?.title ?? ""; $("mini").hidden = !song; $("phone").classList.toggle("none", !song);
  const card = song && `${song.title}\n${l?.name ?? ""}`; if (card === told) return; told = card;
  if (session && window.MediaMetadata && song) session.metadata = new MediaMetadata({ title: song.title, artist: l?.name ?? "StemMixer", artwork: [192, 512].map(n => ({ src: `icons/icon-${n}.png`, sizes: `${n}x${n}`, type: "image/png" })) });
}

const button = (text, act, cls = "") => { const b = make("button", cls, text); b.onclick = act; return b; };
const icon = (svg, label, act, cls = "ic") => { const b = button("", act, cls); b.innerHTML = svg; b.setAttribute("aria-label", label); return b; };
const DOTS = '<svg width="20" height="20" viewBox="0 0 20 20" fill="currentColor"><circle cx="4" cy="10" r="1.8"/><circle cx="10" cy="10" r="1.8"/><circle cx="16" cy="10" r="1.8"/></svg>';
const GRIP = '<svg width="20" height="20" viewBox="0 0 20 20" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><path d="M3 7h14M3 13h14"/></svg>';
const CROSS = '<svg width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><path d="m3 3 10 10M13 3 3 13"/></svg>';
const CHECK = '<svg width="18" height="18" viewBox="0 0 18 18" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"><path d="m4 9.500 3.500 3.500L14 5.500"/></svg>';
const HINT = `MP3, WAV, FLAC, M4A 파일이나 ZIP. 한 곡에 1~16트랙이에요.${matchMedia("(pointer: coarse)").matches ? " 첫 파일을 길게 누르면 여러 개를 고를 수 있어요." : ""}`;

function showList(to = view) { editing = picking = arranging = undo = null; if (view !== to) $("songs").scrollTop = 0; view = to; $("list").hidden = false; if (!busy) hint(""); paintList(); if (performance.now() - scanned > 5000) scan(); }
/* 태블릿 가로에서는 목록이 왼쪽에 남음(제목을 눌러 닫아 둔 것이 아니면) */
function hideList() { $("list").hidden = !docked() || localStorage.pane === "off"; editing = picking = arranging = undo = null; if (!$("list").hidden) paintList(); paint(); steps(); }
function pane() { const off = !$("list").hidden; localStorage.pane = off ? "off" : ""; off ? hideList() : showList(listOf(queue) ? queue : view); draw(); }
function rise() { const a = $("app").classList; if (docked()) return; a.remove("rise"); void $("app").offsetWidth; a.add("rise"); }
$("app").addEventListener("animationend", e => e.target === $("app") && $("app").classList.remove("rise"));
/* 뒤에서 바뀐 것을 그림. 손을 대고 있거나 이름을 쓰는 중이면 미룸(누르려던 단추가 사라지지 않게) */
let pressed = false, stale = false, letGo = 0;
function refresh() {
  if ($("list").hidden) return; if (pressed || held) { stale = true; return; }
  if (!($("list").contains(document.activeElement) && document.activeElement.tagName === "INPUT")) paintList();
}
$("list").addEventListener("pointerdown", () => { clearTimeout(letGo); pressed = true; }, true); // 연달아 누르면 앞에 누른 것의 타이머는 버림
for (const type of ["pointerup", "pointercancel"]) addEventListener(type, () => { if (!pressed) return; clearTimeout(letGo); letGo = setTimeout(() => { pressed = false; if (stale) { stale = false; refresh(); } }, 60); }, true);
function paintList() {
  const l = listOf(view), deep = !!(picking || arranging || l); if (!l && view !== "songs") view = "lists";
  $("app").style.visibility = song && !host.open ? "" : "hidden";
  $("listback").hidden = !deep; $("tabsongs").setAttribute("aria-pressed", view === "songs"); $("tablists").setAttribute("aria-pressed", view !== "songs");
  $("listname").textContent = picking ? picking.into ? "곡 넣기" : "새 재생목록" : arranging ? "순서 바꾸기" : l?.name ?? (view === "lists" ? "재생목록" : "곡"); $("listmore").hidden = !l || !!picking; $("listsort").hidden = !!picking || !!arranging || (l ? l.items : view === "lists" ? lists : [...songs, ...far()]).length < 2; $("listsort").setAttribute("aria-expanded", editing?.id === "sort");
  $("songs").replaceChildren(...editing?.id === "sort" ? [sortRow(l)] : [], ...picking ? pickRows() : l ? itemRows(l) : view === "lists" ? listRows() : songRows()); $("songs").classList.toggle("tidy", !!arranging);
  const some = l?.items.some(byId); $("nav").hidden = !!picking || !!arranging; $("picks").hidden = !picking && !arranging; $("acts").hidden = !!picking || view === "songs";
  if (picking) { $("picks").replaceChildren(button(picking.into ? `${picking.chosen.length}곡 넣기` : `${picking.chosen.length}곡으로 만들기`, putPicked, "openfile"), button("취소", () => { picking = null; paintList(); }, "openfile plain")); $("picks").firstChild.disabled = !picking.chosen.length; }
  else if (arranging) $("picks").replaceChildren(button("완료", () => up(), "openfile"));
  else if (l) { $("acts").replaceChildren(button("재생", () => playFrom(l.id, l.items.map(byId).find(Boolean)), "openfile"), button("곡 넣기", () => pick(l), "openfile plain")); $("acts").firstChild.disabled = !some; }
  else $("acts").replaceChildren(button("새 재생목록", () => pick(null), "openfile plain"));
  where(); steps();
}
$("tabsongs").onclick = () => showList("songs"); $("tablists").onclick = () => showList("lists");
$("listback").onclick = () => up();
$("listsort").onclick = () => { editing = editing?.id === "sort" ? null : { id: "sort" }; paintList(); $("songs").scrollTop = 0; };
/* 정렬 단추들. 곡 화면은 고른 순서를 계속 지키고, 재생목록은 한 번 정렬함(되돌리기 가능) */
function sortRow(l) {
  const li = make("li", "edit"), act = make("div", "act"); li.append(act);
  if (!l && view === "songs") {
    for (const [how, text] of [["name", "이름순"], ["new", "최근 순"], ["hand", "직접 정하기"]]) { const b = button(text, () => how === "hand" ? arrange() : (sorting = localStorage.sorting = how, paintList())); b.setAttribute("aria-pressed", sorting === how); act.append(b); }
    return li;
  }
  const id = l?.id ?? "lists", set = all => { l ? l.items = catchUp(all, l.items, turned) : lists = all; saveLists(); paintList(); }, now = l ? l.items : lists, same = undo?.id === id && undo.items.length === now.length && undo.items.every(x => now.includes(x)), sort = (text, all) => act.append(button(text, () => { if (!same) undo = { id, items: now }; set(all()); /* 그사이 곡을 넣거나 뺐으면 그 전으로는 되돌리지 않음 */ }));
  const about = k => { const s = byId(k), from = s ? s.from : k.slice(1); return { k, title: s ? s.title : nameOf(k), dir: dirOf(from) }; }, title = (a, b) => natural(a.title, b.title);
  if (l) { sort("이름순", () => now.map(about).sort(title).map(x => x.k)); if (new Set(now.map(k => about(k).dir)).size > 1) sort("폴더순", () => now.map(about).sort((a, b) => natural(a.dir, b.dir) || title(a, b)).map(x => x.k)); }
  else sort("이름순", () => [...now].sort((a, b) => natural(a.name, b.name)));
  sort("거꾸로", () => [...now].reverse()); if (same) act.append(button("되돌리기", () => { const was = undo.items; undo = null; set(was); }));
  act.append(make("p", "", "오른쪽 손잡이를 끌어서 직접 바꿀 수도 있어요.")); act.lastChild.classList.add("wide-p"); return li;
}
/* 곡 화면에서 직접 순서 바꾸기. 처음이면 지금 보이는 순서에서 시작 */
function arrange(dir) {
  const all = stacks(); if (sorting !== "hand" && (dir !== undefined || !hand.dirs.length)) hand = { dirs: all.map(x => x.dir), items: Object.fromEntries(all.map(x => [x.dir, x.entries.map(e => e.spot)])) };
  sorting = localStorage.sorting = "hand"; saveHand(); editing = null; arranging = { open: dir ?? (all.length === 1 ? all[0].dir : null) }; if (!busy) hint(all.length > 1 ? "손잡이를 끌어서 바꿔요. 폴더를 누르면 안의 곡이 나와요." : "손잡이를 끌어서 바꿔요."); paintList(); $("songs").scrollTop = 0;
}
function tidyRow(e) {
  const li = make("li"), text = make("div", "pick"); text.append(make("b", "", e.title), make("span", "", e.song ? `${e.song.names.length}트랙, ${clock(e.song.frames / RATE)}` : e.job ? "불러오는 중" : "아직 안 불러왔어요")); li.append(text);
  if (e.spot) { li.dataset.key = e.spot; li.append(grip(li, keys => { hand.items[e.dir] = keys.flatMap(k => turned.get(k) ?? [k]); saveHand(); where(); })); } return li;
}
$("listmore").onclick = () => { editing = editing?.id === view ? null : { id: view, what: "menu" }; paintList(); };
$("miniopen").onclick = () => { hideList(); rise(); };
/* 재생 중인 곡을 위로 쓸면 믹서, 믹서 위쪽을 아래로 쓸면 목록 */
function swipe(el, way, act) {
  let from = null, swiped = false;
  el.addEventListener("pointerdown", e => { from = e.isPrimary && e.pointerType !== "mouse" ? e : null; swiped = false; });
  el.addEventListener("pointermove", e => { if (!from || e.pointerId !== from.pointerId) return; const y = (e.clientY - from.clientY) * way; if (y > 28 && y > Math.abs(e.clientX - from.clientX)) { from = null; swiped = true; act(); } });
  el.addEventListener("click", e => { if (swiped) { e.stopPropagation(); swiped = false; } }, true);
}
swipe($("mini"), -1, () => $("miniopen").onclick()); swipe($("app").querySelector(".head"), 1, () => docked() || $("song").onclick());

/* 고칠 수 있는 이름, 지우기 전에 묻기 */
const edit = (id, what) => () => { editing = what && { id, what }; paintList(); };
function nameField(value, label, done) {
  const name = make("input"); name.value = value; name.enterKeyHint = "done"; name.maxLength = 80; name.setAttribute("aria-label", label);
  const ok = () => { const v = name.value.trim(); editing = null; if (v) done(v); paintList(); };
  name.onkeydown = e => { if (!e.isComposing && e.key === "Enter") ok(); if (e.key === "Escape") edit()(); };
  queueMicrotask(() => name.focus()); return [name, button("저장", ok, "go2")];
}
function songRow(s, tap, menu) {
  const li = make("li", s === song ? "now" : ""), choose = button("", tap, "pick"), what = editing?.id === s.id ? editing.what : null;
  choose.append(make("b", "", s.title), make("span", "", `${s.names.length}트랙, ${clock(s.frames / RATE)}, ${size(s.bytes)}`));
  const more = icon(DOTS, `${s.title} 더 보기`, edit(s.id, what ? null : "menu")); more.setAttribute("aria-expanded", !!what); li.append(choose, more); if (!what) return li;
  const act = make("div", "act"); li.append(act);
  if (what === "menu") act.append(...menu, button("제목 바꾸기", edit(s.id, "name")), ...view === "songs" ? [button("지우기", edit(s.id, "drop"))] : []);
  if (what === "drop") act.append(make("p", "", "소리와 저장한 믹스를 지울까요?"), button("취소", edit()), button("지우기", () => remove(s), "del"));
  if (what === "name") act.append(...nameField(s.title, "곡 제목", v => { s.title = v; saveSong(s); if (s === song) $("title").textContent = v; }));
  if (what === "into") {
    for (const l of lists) act.append(button(l.name, () => { l.items = swap([...l.items.filter(k => k !== s.id), s.id], ""); editing = null; saveLists(); paintList(); toast(`'${l.name}'에 넣었어요.`); }));
    act.append(button("새 재생목록", () => pick(null, [s.id])));
  }
  return li;
}
function songRows() {
  const all = stacks(), rows = []; if (!all.length) return [make("li", "empty", `아직 곡이 없어요. '폴더 열기'로 음원이 든 폴더를 고르면 안에 있는 곡을 바로 모두 불러와요. 폴더를 이어서 더 열어도 되고, 여러 폴더가 든 바깥 폴더를 고르면 한꺼번에 들어와요.\n\n'파일 열기'로 파트별 파일을 직접 골라도 이름을 보고 곡마다 나눠요. ${HINT}`)];
  for (const { dir, name, entries } of all) {
    if (dir || all.length > 1) { rows.push(...stackHead(dir, name, entries, all.length > 1)); if (arranging ? arranging.open !== dir : folded.has(dir)) continue; }
    if (arranging) { rows.push(...entries.map(tidyRow)); continue; }
    for (const { song: s, job, far: f } of entries) rows.push(s ? songRow(s, () => playFrom("", s), [button("재생목록에 넣기", lists.length ? edit(s.id, "into") : () => pick(null, [s.id]))]) : job ? farRow(job, job.title, "", null, true) : farRow(f.from, f.title, f.zip ? "" : `${f.tracks.length}트랙, `, () => bringIn([f])));
  }
  return rows;
}
async function remove(...gone) {
  if (gone.includes(song)) { player.close(); song = null; delete localStorage.last; played(); }
  songs = songs.filter(x => !gone.includes(x)); editing = null; for (const s of gone) if (s.from) { hide(s.from); settle(s.id, `@${s.from}`); } else settle(s.id); // 폴더의 곡은 재생목록에 남아서 다시 불러올 수 있음
  tellFolders(); paintList(); for (const s of gone) { await dropSong(s.id); await store.call("remove", { song: s.id }).catch(() => {}); } tidyGauge();
}

/* 재생목록 */
function listRows() {
  if (!lists.length) return [make("li", "empty", "아직 재생목록이 없어요. 곡을 골라 순서대로 묶어 두면 이어서 재생돼요.")];
  return lists.map(l => {
    const li = make("li", l.id === queue && song ? "now" : ""), have = l.items.map(byId).filter(Boolean), left = l.items.length - have.length;
    const go = button("", () => showList(l.id), "pick"); go.append(make("b", "", l.name), make("span", "", `${l.items.length}곡, ${clock(have.reduce((n, s) => n + s.frames / RATE, 0))}${left ? `. ${left}곡은 아직 안 불러왔어요` : ""}`)); li.append(go);
    if (lists.length > 1) { li.dataset.key = l.id; li.append(grip(li, keys => { lists = keys.map(listOf); undo = null; saveLists(); })); } return li;
  });
}
/* 재생목록에 있지만 이 기기에 아직 없는 곡. 다른 기기에서 옮겨 온 것이면 폴더 이름이 다를 수 있어서 제목으로도 찾음 */
const nameOf = key => awaited.find(w => w.key === key)?.title ?? key.slice(1).split("/").at(-1);
async function bringFar(key) {
  const look = () => { const all = known(); return all.find(x => `@${x.from}` === key || key.startsWith(`@${x.from}/`)) ?? all.find(x => x.title === nameOf(key)); };
  let f = look(); if (!f) { const shut = folders.filter(x => x.handle && !x.songs); if (shut.length) { await scan(shut, true); f = look(); } }
  f ? bringIn([{ ...f, alias: key }]) : toast(key.includes("/") ? "이 곡이 든 폴더를 '폴더 열기'로 다시 열어 주세요." : "이 곡의 파일을 '파일 열기'로 열어 주세요.");
}
function itemRows(l) {
  const rows = l.items.map(key => {
    const s = byId(key), out = button("목록에서 빼기", () => { const gone = catchUp([key], l.items, turned)[0]; if (gone === key || turned.get(key)?.includes(gone)) l.items = l.items.filter(k => k !== gone); editing = null; saveLists(); paintList(); });
    const li = s ? songRow(s, () => playFrom(l.id, s), [out]) : farRow(key.slice(1), nameOf(key), "", () => bringFar(key));
    if (!s) { const what = editing?.id === key; li.append(icon(DOTS, `${nameOf(key)} 더 보기`, edit(key, what ? null : "menu"))); if (what) { const act = make("div", "act"); act.append(out); li.append(act); } }
    li.dataset.key = key; li.insertBefore(grip(li, keys => { l.items = catchUp(keys, l.items, turned); undo = null; saveLists(); }), li.children[2] ?? null); return li;
  });
  if (!rows.length) rows.push(make("li", "empty", "아직 곡이 없어요. '곡 넣기'를 눌러 주세요."));
  if (editing?.id === l.id) {
    const li = make("li", "edit"), act = make("div", "act"); li.append(act); rows.unshift(li);
    if (editing.what === "menu") act.append(button("이름 바꾸기", edit(l.id, "name")), button("재생목록 지우기", edit(l.id, "drop")));
    if (editing.what === "drop") act.append(make("p", "", "재생목록을 지울까요? 곡은 남아요."), button("취소", edit()), button("지우기", () => { lists = lists.filter(x => x !== l); if (queue === l.id) setQueue(""); saveLists(); showList("lists"); }, "del"));
    if (editing.what === "name") act.append(...nameField(l.name, "재생목록 이름", v => { l.name = v; saveLists(); }));
  }
  return rows;
}
/* 끌어서 순서 바꾸기. 끄는 줄은 그대로 두고 다른 줄을 옮김 */
function grip(li, save) {
  const g = icon(GRIP, `${li.querySelector("b").textContent} 순서 바꾸기`, null, "ic grip"), ul = $("songs"), mid = o => { const b = o.getBoundingClientRect(); return b.top + b.height / 2; };
  const keep = () => { let o = li; while (o.previousElementSibling?.dataset.key) o = o.previousElementSibling; const keys = []; for (; o?.dataset.key; o = o.nextElementSibling) keys.push(o.dataset.key); save(keys); };
  g.onpointerdown = e => { held = li; li.classList.add("held"); g.setPointerCapture(e.pointerId); };
  let y = 0, rolling = 0;
  const settleAt = () => { let o; while ((o = li.previousElementSibling)?.dataset.key && y < mid(o)) ul.insertBefore(o, li.nextSibling); while ((o = li.nextElementSibling)?.dataset.key && y > mid(o)) ul.insertBefore(o, li); };
  const roll = () => { // 위아래 끝에 대고 있으면 손가락을 멈춰도 계속 넘어감
    rolling = 0; if (held !== li) return; const box = ul.getBoundingClientRect(), by = y < box.top + 36 ? -8 : y > box.bottom - 36 ? 8 : 0, was = ul.scrollTop; if (!by) return;
    ul.scrollTop += by; settleAt(); if (ul.scrollTop !== was) rolling = requestAnimationFrame(roll);
  };
  g.onpointermove = e => { if (held !== li) return; y = e.clientY; settleAt(); rolling ||= requestAnimationFrame(roll); };
  g.onpointerup = g.onpointercancel = () => { if (held === li) { held = null; keep(); paintList(); } };
  g.onkeydown = e => {
    const o = e.key === "ArrowUp" ? li.previousElementSibling : e.key === "ArrowDown" ? li.nextElementSibling : null; if (!o?.dataset.key) return;
    e.preventDefault(); e.key === "ArrowUp" ? ul.insertBefore(li, o) : ul.insertBefore(o, li); g.focus(); keep();
  };
  return g;
}

/* 곡 고르기: 누른 순서대로 들어감 */
function pick(into, chosen = []) {
  let n = lists.length + 1; while (lists.some(l => l.name === `재생목록 ${n}`)) n++;
  editing = null; picking = { into, name: `재생목록 ${n}`, named: false, chosen }; if (!busy) hint(""); paintList(); $("songs").scrollTop = 0;
}
function pickRows() {
  const p = picking, had = new Set(p.into?.items), rows = [];
  const all = songs.map(s => ({ ...entryOf(s), key: s.id, sub: `${s.names.length}트랙, ${clock(s.frames / RATE)}` }));
  for (const s of far()) all.push({ key: `@${s.from}`, title: s.title, dir: dirOf(s.from), spot: s.from, sub: `${s.zip ? "ZIP" : `${s.tracks.length}트랙`}, 넣으면 불러와요` });
  if (!p.into) { const li = make("li", "edit"), act = make("div", "act"), name = make("input"); name.value = p.name; name.maxLength = 80; name.enterKeyHint = "done"; name.setAttribute("aria-label", "재생목록 이름"); name.oninput = () => { p.name = name.value; p.named = true; }; name.onkeydown = e => { if (e.key === "Enter" && !e.isComposing) name.blur(); }; act.append(name); li.append(act); rows.push(li); }
  if (!all.length) rows.push(make("li", "empty", "먼저 '곡' 화면에서 파일이나 폴더를 열어 주세요."));
  for (const { dir, name, entries } of shelves(all, { how: sorting, hand })) {
    const open = entries.filter(e => !had.has(e.key)), every = open.length && open.every(e => p.chosen.includes(e.key)), head = make("li", "sub"); head.append(make("span", "", name || "직접 연 곡"));
    if (open.length > 1) head.append(button(every ? "모두 빼기" : "모두 고르기", () => {
      const keys = open.map(e => e.key); p.chosen = every ? p.chosen.filter(k => !keys.includes(k)) : [...new Set([...p.chosen, ...keys])]; if (!every && !p.named && dir) p.name = name; paintList();
    }, "small")); rows.push(head);
    for (const e of entries) {
      const li = make("li", "choice"), at = p.chosen.indexOf(e.key), in_ = had.has(e.key), b = button("", () => { p.chosen = at < 0 ? [...p.chosen, e.key] : p.chosen.filter(k => k !== e.key); paintList(); }, "pick"), box = make("i", "box", at < 0 ? "" : at + 1), text = make("span", "text");
      if (in_) box.innerHTML = CHECK; text.append(make("b", "", e.title), make("span", "", in_ ? "이미 들어 있어요" : e.sub)); b.append(box, text); b.disabled = in_; b.setAttribute("role", "checkbox"); b.setAttribute("aria-checked", in_ || at >= 0); li.append(b); rows.push(li);
    }
  }
  return rows;
}
function putPicked() {
  const p = picking; let l = p.into; if (!l) lists.push(l = { id: crypto.randomUUID(), name: p.name.trim() || "재생목록", items: [] });
  l.items = [...new Set([...l.items, ...p.chosen])]; saveLists(); showList(l.id);
  const all = known(), some = p.chosen.map(k => all.find(s => `@${s.from}` === k)).filter(Boolean); if (some.length) bringIn(some);
}

/* ---- 불러오기: 줄을 세워 한 곡씩. 불러오는 동안 더 넣거나 뺄 수 있음 ---- */
let busy = false, line = [], working = null, stopping = false, doing = "", gone = 0, done = 0, unwanted = null; // line[0]이 지금 불러오는 곡(gone: 얼마나 됐는지, 0~1), done: 이번에 끝낸 곡 수
const STOP = new Error("stop"), SKIP = new Error("skip"), inLine = from => line.findIndex(j => j.alias === `@${from}` || j.from && (j.from === from || j.from.startsWith(`${from}/`)));
function hint(text, bad = false) { $("openhint").textContent = text; $("openhint").classList.toggle("bad", bad); }
$("stopopen").onclick = () => { stopping = true; line.splice(1); $("stopopen").disabled = true; hint("멈추고 있어요."); };
async function openFiles(files) {
  if (files.length === 1 && /\.(txt|json)$/i.test(files[0].path)) { $("setgo").onclick(); return offer(files[0].file); } // 다른 기기에서 옮겨 온 파일
  if (!files.length) return; showList("songs"); if (!busy) hint("파일을 확인하고 있어요."); let found;
  try { found = await plan(files); } catch (e) { return busy ? toast(e.message) : hint(e.message, true); }
  return bringIn(found);
}
function progress() {
  if (stopping || !line.length) return; const all = line.length + done, row = document.querySelector(".doing"); hint(all > 1 ? `${done + 1}/${all}곡 불러오는 중. ${line[0].title}` : `${line[0].title} ${doing}`); $("openbar").style.transform = `scaleX(${(done + gone) / all})`;
  if (row) { row.textContent = doing; row.closest("li").style.setProperty("--done", gone); }
}
function bringIn(some) { line.push(...some.filter(s => !s.from || inLine(s.from) < (stopping && busy ? 1 : 0))); refresh(); if (busy) progress(); return working ??= bringAll().finally(() => { working = null; if (line.length) bringIn([]); }); }
async function bringAll() {
  busy = true; stopping = false; $("openbar").hidden = false; $("openbar").style.transform = "scaleX(0)"; $("stopopen").hidden = $("stopopen").disabled = false; navigator.storage.persist?.().catch(() => {}); awake();
  const bad = [], left = [], writer = new Store(); let last = null, count = 0, anew = 0, same = 0; done = 0; // 읽는 일과 나눔: 쓰기를 마무리하는 몇 초 동안 듣던 곡이 끊기지 않게
  while (line.length) {
    const job = line[0]; doing = "불러오는 중"; gone = 0; refresh(); progress();
    try {
      if (job.zip) {
        const inside = await plan([job.zip]); if (unwanted === job) throw SKIP; const parts = inside.map(x => ({ ...x, from: inside.length > 1 ? `${job.from}/${x.title}` : job.from }));
        for (const k of [`@${job.from}`, job.alias]) settle(k, ...parts.map(x => `@${x.from}`)); line.splice(0, 1, ...stopping ? [] : parts); if (stopping) break; continue;
      }
      if (job.dropped.length) left.push(`${job.title}: ${job.dropped.join(", ")}`);
      for (const { file } of job.tracks) if (file.open) file.file = await file.open(); // 크기와 날짜를 알아야 같은 파일인지 봄
      const source = sourceOf(job.tracks), twin = songs.find(x => job.from && x.from === job.from || x.source && x.source === source && oneFile(x, job)); // 다시 연 것이면 새로 생긴 곡만
      if (twin) { last = twin; same++; if (job.from && twin.from !== job.from) { if (twin.from) hide(twin.from); twin.from = job.from; saveSong(twin); } }
      else {
        const next = await bring(writer, job, at => {
          if (stopping) throw STOP; if (unwanted === job) throw SKIP; gone = at; doing = gone < 1 ? `불러오는 중 ${Math.floor(gone * 100)}%` : "저장하는 중"; progress();
        }), had = songs.length; if (unwanted === job) { await dropSong(next.id); await store.call("remove", { song: next.id }).catch(() => {}); throw SKIP; } if (next.from !== job.from) { next.from = job.from; await saveSong(next); } /* 그사이 바깥 폴더를 열어 자리가 바뀜 */ last = await keepSong(next); count++; if (songs.length === had) anew++;
      }
      if (job.from) { settle(`@${job.from}`, last.id); hide(job.from, false); } if (job.alias) settle(job.alias, last.id);
    } catch (e) {
      if (e === STOP) { line.shift(); break; } if (e === SKIP) { line.shift(); if (stopping) break; continue; }
      bad.push(`${job.title}: ${e instanceof ImportError ? e.message : e.name === "NotFoundError" || e.name === "NotAllowedError" ? "파일을 읽을 수 없어요. 폴더나 파일을 다시 골라 주세요." : `열지 못했어요. ${e.message}`}`);
      if (e.message === FULL) { if (line.length > 1) bad.push(`아직 못 불러온 곡이 ${line.length - 1}곡 더 있어요.`); line = []; break; } // 다음 곡도 마찬가지
    }
    line.shift(); done++; tellFolders(); if (stopping) break;
  }
  writer.close(); busy = false; unwanted = null; /* line에 남은 것은 멈춘 뒤에 새로 넣은 곡. 이어서 불러옴 */ $("openbar").hidden = true; tellFolders(); $("stopopen").hidden = true; awake(); refresh(); study();
  if (bad.length) hint(bad.join("\n"), true); else if (stopping) hint(count ? `그만 열었어요. ${count}곡은 목록에 있어요.` : "그만 열었어요.");
  else if (count + same === 1 && !player.playing && !$("list").hidden && view === "songs" && !picking) { hint(""); setQueue(""); if (last === song || await openSong(last)) hideList(); }
  else hint(!count ? same === 1 ? "이미 목록에 있는 곡이에요." : `${same}곡 모두 이미 목록에 있어요.` : same ? `새로 연 곡은 ${count}개예요. 이미 있던 ${same}곡은 그대로 뒀어요.` : count === 1 ? anew ? `'${last.title}' 곡의 소리를 새 파일로 바꿨어요. 믹스는 그대로예요.` : `'${last.title}' 곡을 목록에 넣었어요.` : anew ? `${count}곡을 열었어요. 이미 있던 ${anew}곡은 소리만 새 파일로 바꿨어요.` : `${count}곡을 목록에 넣었어요.`);
  if (left.length) toast(`다른 파트와 소리가 겹치는 파일은 뺐어요. ${left.join(" / ")}`);
}
/* 제목과 트랙이 같은 곡을 다시 열면 소리만 바꾸고 믹스는 둠. 듣던 곡이면 그 자리에서 새 소리로 이어 감. 다른 폴더의 같은 제목은 다른 곡 */
async function keepSong(next) {
  const old = songs.find(x => x.title === next.title && x.names.join("\n") === next.names.join("\n") && !(x.from && next.from && x.from !== next.from)); if (!old) { songs.push(next); claim(next); return next; }
  const live = old === song, on = player.playing, at = player.time; if (live) { keepNow(); song = null; }
  next.mix = old.mix; next.info = old.info; next.p16 = old.p16; next.added = old.added; next.from ??= old.from; saveSong(next); songs[songs.indexOf(old)] = next; settle(old.id, next.id);
  if (live) await openSong(next, on, { at, passing: parked }); dropSong(old.id).then(() => store.call("remove", { song: old.id })).catch(() => {}); return next;
}
const picked = input => { const files = [...input.files].map(file => ({ path: file.webkitRelativePath || file.name, file })); input.value = ""; return files; };
/* 태블릿: 크롬이 고르는 앱 대신 안드로이드의 파일 창을 바로 엶. 기기에 드라이브 앱이 있으면 그 창의 왼쪽 메뉴에 드라이브가 나옴 */
const tablet = matchMedia("(pointer: coarse)").matches && Math.min(screen.width, screen.height) >= 600;
$("openfile").onclick = async () => {
  if (!tablet || !window.showOpenFilePicker) return $("files").click();
  let handles; try { handles = await showOpenFilePicker({ id: "songs", multiple: true }); } catch (e) { return e.name === "AbortError" ? null : $("files").click(); }
  if (!busy) hint("파일을 확인하고 있어요."); let files; try { files = await Promise.all(handles.map(async h => { const file = await h.getFile(); return { path: file.name || h.name, file }; })); } catch { return hint("파일을 읽을 수 없어요. 드라이브의 파일이면 인터넷 연결을 확인하고 다시 골라 주세요.", true); }
  await openFiles(files);
};
$("files").onchange = () => openFiles(picked($("files")));

/* ---- 폴더: 열면 안의 곡을 모두 줄에 세움. 여러 개를 연결해 두고, 곡 목록은 폴더마다 묶어서 보여 줌 ---- */
/* { name, handle?, songs: null | [], off: [], rest }  songs가 null이면 다시 허락받아야 함. off: 지워서 안 보이는 곡의 from과 폴더(`폴더/`). rest: 아직 안 불러온 곡 수(모르면 undefined) */
let folders = [], scanned = 0; const folded = new Set(JSON.parse(localStorage.folded ?? "[]"));
const under = (from, dir) => from === dir || from.startsWith(`${dir}/`), ownerOf = dir => folders.find(f => under(dir, f.name));
const known = () => folders.flatMap(f => f.songs ?? []), seen = f => (f.songs ?? []).filter(s => !f.off.includes(s.from) && !f.off.includes(`${s.dir}/`)), far = (some = folders) => some.flatMap(seen).filter(s => !mine(s));
const mine = s => songs.find(x => x.from ? x.from === s.from || s.zip && x.from.startsWith(`${s.from}/`) : !s.zip && x.title === s.title && x.names.join("\n") === s.tracks.map(t => t.name).join("\n"));
/* 크기와 날짜가 같은 파일이 다른 폴더에도 있음: 같은 폴더를 다른 길로 연 것이면 하나로 보고, 베껴 둔 것이면 따로 불러옴(폴더마다 믹스가 다를 수 있음) */
const oneFile = (x, job) => { const f = x.from && ownerOf(x.from); return !f || !job.from || f.songs && !f.songs.some(s => under(x.from, s.from)) || x.title === job.title && dirOf(x.from).split("/").at(-1) === dirOf(job.from).split("/").at(-1); };
/* 폴더의 곡을 목록에서 감추거나(지운 곡) 다시 보임. 폴더를 다시 열면 모두 보임 */
function hide(from, on = true) {
  const f = from && ownerOf(from); if (!f) return; const zip = dirOf(from), gone = isZip(zip) ? [from, zip] : [from]; f.off = [...f.off.filter(p => !gone.includes(p)), ...on ? gone : []];
}
let kept = "";
function tellFolders() {
  for (const f of folders) if (f.songs) f.rest = far([f]).length;
  const all = folders.filter(f => f.handle).map(({ name, handle, off, rest }) => ({ name, handle, off, rest })), now = JSON.stringify(all.map(f => [f.name, f.off, f.rest])); if (now !== kept) { kept = now; remember(all); }
}
$("openfolder").onclick = async () => {
  if (!window.showDirectoryPicker) return $("folder").click(); // iPhone 등: 앱을 닫으면 다시 골라야 함
  let handle; try { handle = await showDirectoryPicker({ id: "stems", mode: "read" }); } catch (e) { return e.name === "AbortError" ? null : toast("이 폴더는 열 수 없어요. 다른 폴더를 골라 주세요."); }
  await connect([handle]);
};
$("folder").onchange = () => openFolders(picked($("folder")));
/* 연결해 둘 수 없는 폴더(iPhone, PC에서 끌어다 놓은 것). 불러온 곡은 남고, 새 곡을 보려면 다시 열어야 함 */
function openFolders(files) {
  showList("songs"); const roots = new Map(); for (const f of files) { const name = f.path.split("/")[0]; roots.set(name, [...roots.get(name) ?? [], f]); }
  arrived([...roots].map(([name, files]) => { let f = folders.find(x => !x.handle && x.name === name); if (!f) folders.push(f = { name }); Object.assign(f, { songs: songsInside(files), off: [] }); return [f, name]; }));
}
async function connect(handles) {
  const way = (a, b) => a.resolve(b).catch(() => null), all = []; showList("songs"); if (!busy) hint("폴더를 살펴보고 있어요.");
  for (const handle of handles) {
    let f = null, at = null; for (const x of folders) if (x.handle && !at && (at = await way(x.handle, handle) ?? (await x.handle.isSameEntry(handle).catch(() => false) ? [] : null))) f = x;
    if (f) { const dir = [f.name, ...at].join("/").normalize("NFC"); if (!at.length) f.handle = handle; f.off = f.off.filter(p => !under(p, dir)); all.push([f, dir, handle]); continue; } // 이미 연 폴더이거나 그 안의 폴더
    let name = handle.name.normalize("NFC"); for (let n = 2; folders.some(x => x.name === name && x.handle); n++) name = `${handle.name.normalize("NFC")} (${n})`;
    for (const x of [...folders]) if (x.handle) { const at = await way(handle, x.handle); if (at?.length) { folders.splice(folders.indexOf(x), 1); rename(x.name, [name, ...at].join("/").normalize("NFC")); } } // 연 폴더를 품은 바깥 폴더
    folders.push(f = { name, handle, songs: null, off: [], rest: undefined }); all.push([f, name, handle]);
  }
  await scan(all.map(([f]) => f)); for (const [f, dir, handle] of all) if (!f.songs) f.songs = songsInside(await filesUnder(handle, dir).catch(() => [])); // 바깥 폴더는 허락이 끝났어도 방금 고른 곳은 읽을 수 있음
  return arrived(all);
}
function rename(old, now) {
  const next = from => from && under(from, old) ? now + from.slice(old.length) : from;
  for (const s of songs) if (s.from !== next(s.from)) { s.from = next(s.from); saveSong(s); }
  for (const j of line) { j.from = next(j.from); if (j.alias) j.alias = `@${next(j.alias.slice(1))}`; }
  for (const l of lists) l.items = l.items.map(k => k[0] === "@" ? `@${next(k.slice(1))}` : k); saveLists();
  hand = { dirs: hand.dirs.map(next), items: Object.fromEntries(Object.entries(hand.items).map(([d, all]) => [next(d), all.map(next)])) }; saveHand();
}
/* 새로 연 폴더(all: [폴더, 그 안에서 연 자리])의 곡을 바로 불러옴 */
function arrived(all) {
  const left = [], dirs = [];
  for (const [f, dir] of all) {
    if (!folders.includes(f)) continue; const inside = seen(f).filter(s => under(s.dir, dir));
    if (!inside.length) { if (f.songs) toast(`'${dir.split("/").at(-1)}' 폴더에는 열 수 있는 음원이 없어요. 다른 폴더를 골라 주세요.`); if (!seen(f).length) folders.splice(folders.indexOf(f), 1); continue; }
    for (const s of inside) { const m = mine(s); if (!m) left.push(s); else if (!m.from) { m.from = s.from; saveSong(m); } dirs.push(s.dir); }
  }
  for (const d of dirs) folded.delete(d); keepFolds(); tellFolders(); paintList(); if (!dirs.length) return busy || hint("");
  [...$("songs").querySelectorAll(".folder")].find(x => dirs.includes(x.dataset.dir))?.scrollIntoView({ block: "start" });
  if (!left.length) return busy ? toast("이 폴더의 곡은 모두 불러왔어요.") : hint("이 폴더의 곡은 모두 불러왔어요.");
  if (left.length > 1 && !localStorage.toldmore) { localStorage.toldmore = 1; toast("불러오는 동안 다른 폴더도 이어서 열 수 있어요."); }
  navigator.storage.estimate?.().then(e => { // 막지 않고 알려만 줌. 곡 크기는 지금까지 불러온 곡의 평균(없으면 4분 4트랙쯤)으로 어림
    const need = left.length * (songs.length ? songs.reduce((n, s) => n + s.bytes, 0) / songs.length : 184e6), room = e.quota - e.usage; if (need > room) toast(`${left.length}곡을 모두 넣기에는 공간이 모자랄 수 있어요. 앞으로 ${size(room)}까지 쓸 수 있어요.`);
  }, () => {}); return bringIn(left);
}
/* 연결한 폴더를 다시 읽음. 새로 생긴 곡은 보여 주기만 하고, 불러오는 것은 폴더를 열거나 눌렀을 때만 */
async function scan(some = folders, ask = false) {
  scanned = performance.now(); // 읽는 동안 화면을 오가도 또 읽지 않게
  const names = l => l?.map(s => `${s.from} ${s.tracks?.length}`).join("\n"); let news = false;
  for (const f of [...some]) if (f.handle) try {
    if (!await allowed(f.handle, ask)) { news ||= !!f.songs; f.songs = null; continue; }
    const list = songsInside(await filesUnder(f.handle, f.name)); if (folders.includes(f) && names(list) !== names(f.songs)) { f.songs = list; news = true; }
  } catch { if (folders.includes(f)) { folders.splice(folders.indexOf(f), 1); news = true; toast(`'${f.name}' 폴더를 읽지 못했어요. 옮기거나 지웠다면 다시 골라 주세요.`); } }
  scanned = performance.now(); tellFolders(); if (news && !editing) refresh();
}
/* 다시 허락받고 아직 안 불러온 곡을 모두 */
async function bringRest(f, dir) { await scan([f], true); const left = far([f]).filter(s => !dir || s.dir === dir); left.length ? bringIn(left) : f.songs && (busy ? toast : hint)("새로 넣은 곡이 없어요."); }

/* 곡 화면의 묶음: 폴더마다 불러온 곡, 기다리는 곡, 안 불러온 곡을 제자리에 */
function stacks() {
  const all = songs.map(entryOf), soon = Date.now(); // 불러오는 중인 곡은 가장 나중에 넣은 것으로
  for (const j of line) if (!j.from || !mine(j)) all.push({ title: j.title, dir: dirOf(j.from), spot: j.from, added: soon, job: j });
  for (const s of far()) if (inLine(s.from) < 0) all.push({ title: s.title, dir: s.dir, spot: s.from, far: s });
  const out = shelves(all, { how: sorting, hand, more: folders.filter(f => !f.songs && f.rest !== 0).map(f => f.name) });
  const short = dir => dir.split("/").slice(1).join(" / ") || dir; for (const x of out) x.name = !x.dir ? "직접 연 곡" : out.filter(o => short(o.dir) === short(x.dir)).length > 1 ? x.dir.split("/").join(" / ") : short(x.dir);
  return out;
}
const keepFolds = () => { localStorage.folded = JSON.stringify([...folded]); };
function stackHead(dir, name, entries, many) {
  const f = dir && ownerOf(dir), have = entries.filter(e => e.song), left = entries.filter(e => e.far), id = `@${dir}`, what = editing?.id === id ? editing.what : null, lost = f && !f.songs && f.rest !== 0 && dir === f.name;
  const li = make("li", "folder"), fold = button("", () => { if (arranging) { arranging.open = arranging.open === dir ? null : dir; return paintList(); } folded.has(dir) ? folded.delete(dir) : folded.add(dir); keepFolds(); paintList(); }, "fold"), text = make("span"); li.dataset.dir = dir;
  const sum = have.length ? `${have.length}곡, ${size(have.reduce((n, e) => n + e.song.bytes, 0))}` : "";
  text.append(make("b", "", name), make("span", "", lost ? [sum, f.rest ? `${f.rest}곡은 아직 안 불러왔어요` : "다시 연결하면 곡이 보여요"].filter(Boolean).join(". ") : have.length === entries.length ? sum : `${entries.length}곡 중 ${have.length}곡 불러왔어요`));
  fold.innerHTML = '<svg width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="m4 6 4 4 4-4"/></svg>'; fold.append(text); fold.setAttribute("aria-expanded", arranging ? arranging.open === dir : !folded.has(dir)); li.append(fold);
  if (arranging) { if (many && arranging.open === null) { li.dataset.key = `/${dir}`; li.append(grip(li, keys => { hand.dirs = keys.map(k => k.slice(1)); saveHand(); where(); })); } return [li]; }
  if (lost) li.append(f.rest ? button("이어서 불러오기", () => bringRest(f), "small") : button("다시 연결", () => scan([f], true), "small")); else if (left.length > 1) li.append(button(left.length === entries.length ? "모두 불러오기" : "나머지 불러오기", () => bringIn(left.map(e => e.far)), "small"));
  if (!dir) return [li]; const more = icon(DOTS, `${name} 폴더 더 보기`, edit(id, what ? null : "menu")); more.setAttribute("aria-expanded", !!what); li.append(more); if (!what) return [li];
  const row = make("li", "edit"), act = make("div", "act"), out = () => dropStack(dir); row.append(act);
  if (what === "menu") act.append(...f?.handle ? [button("새 곡 찾기", () => { editing = null; bringRest(f, dir); paintList(); })] : [], ...entries.length > 1 ? [button("순서 바꾸기", () => arrange(dir))] : [], button("폴더 지우기", have.length ? edit(id, "drop") : out));
  if (what === "drop") act.append(make("p", "", `불러온 ${have.length}곡의 소리와 저장한 믹스를 지울까요? 원래 폴더의 파일은 그대로예요.`), button("취소", edit()), button("지우기", out, "del"));
  return [li, row];
}
function dropStack(dir) {
  const f = ownerOf(dir), here = x => dirOf(x.from) === dir; for (const j of line.filter(here)) unline(j);
  if (f) f.off = [...new Set([...f.off, `${dir}/`, ...isZip(dir) ? [dir] : []])]; if (f && !seen(f).length && !songs.some(s => s.from && under(s.from, f.name) && !here(s))) folders.splice(folders.indexOf(f), 1);
  return remove(...songs.filter(here));
}
function unline(job) { const at = line.indexOf(job); if (at > 0) line.splice(at, 1); else if (!at) unwanted = job; }
/* 아직 불러오지 않은 곡 한 줄(what: 폴더 안의 자리나 줄에 선 곡). 기다리는 중에 누르면 다음 차례로 */
function farRow(what, title, about, bring, out = false) {
  const now = () => what.tracks || what.zip ? line.indexOf(what) : inLine(what), at = now(), li = make("li", "far"), b = button("", () => {
    const at = now(); if (at < 0) return bring?.(); if (at < 1) return; if (at > 1) { line.splice(1, 0, ...line.splice(at, 1)); paintList(); } toast(`'${title}' 곡을 바로 다음에 불러와요.`);
  }, "pick");
  b.append(make("b", "", title), make("span", at === 0 ? "doing" : "", at === 0 ? doing : at > 0 ? "기다리는 중" : `${about}누르면 불러와요`)); li.append(b); if (at === 0) li.classList.add("coming");
  if (at >= 0 && out) li.append(icon(CROSS, `${title} 빼기`, () => { unline(what); hide(what.from); tellFolders(); paintList(); })); return li;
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
  const entries = [...e.dataTransfer.items].map(i => i.webkitGetAsEntry?.()).filter(Boolean), files = (await Promise.all(entries.map(x => walk(x)))).flat(), loose = files.filter(f => !f.path.includes("/")), inside = files.filter(f => f.path.includes("/"));
  if (loose.length || !inside.length) openFiles(loose); if (inside.length) openFolders(inside); // 폴더를 여러 개 놓아도 폴더마다 묶임
});

/* ---- 설정, 알림, 화면 방향 ---- */
let toasting = 0;
function toast(text) { $("toast").textContent = text; $("toast").hidden = false; $("toast").style.bottom = song && !host.open && !covered() && !sheet() ? `${$("phone").getBoundingClientRect().bottom - $("play").getBoundingClientRect().top + 8}px` : ""; /* 믹서에서는 파형과 버튼을 가리지 않게 그 위에 */ clearTimeout(toasting); toasting = setTimeout(() => $("toast").hidden = true, 5000); }
const home = () => showList(listOf(queue) ? queue : "songs");
$("song").onclick = () => docked() ? pane() : home();
$("listset").innerHTML = $("setgo").innerHTML; $("listset").onclick = () => $("setgo").onclick();
$("setback").onclick = () => up();
/* 기본 볼륨: 새로 불러오는 곡의 파트별 시작 볼륨 */
const bases = Object.entries(KINDS).map(([part, name]) => {
  const value = make("span", "db"), row = makeSlide({ cls: "main", label: `${name} 기본 볼륨`, reset: .75, get: () => fromDb(base[part] ?? 0), text: () => dbText(base[part] ?? 0), set: x => { const d = Math.max(-48, Math.round(toDb(x) * 2) / 2); if (d) base[part] = d; else delete base[part]; }, done: rebased });
  row.append(make("i", "zero"), make("span", "nm", name), value); const paint = row.paint; row.paint = () => { paint(); value.textContent = dbText(base[part] ?? 0); }; return row;
});
$("bases").append(...bases);
function paintBase() { bases.forEach(b => b.paint()); $("basereset").disabled = !based(); $("basetext").textContent = Object.keys(KINDS).filter(k => k in base).map(k => `${KINDS[k]} ${dbText(base[k])}`).join(", ") || "모든 파트 0 dB"; }
function rebased() { localStorage.base = JSON.stringify(base); paintBase(); if (song && mix === "base") choose(based() ? "base" : "same"); else paint(); }
$("basego").onclick = () => { $("base").hidden = false; steps(); }; $("baseback").onclick = () => up(); $("basereset").onclick = () => { base = {}; rebased(); }; paintBase();
$("awakeset").onclick = () => { localStorage.sleep = localStorage.sleep ? "" : 1; $("awakeset").setAttribute("aria-checked", !localStorage.sleep); awake(); };

/* 내비게이션 바가 앱 아래쪽을 덮는 기기가 있어서, 그 높이만큼 앱을 줄일 수 있게 함 */
const LIFT = 56, lifted = () => localStorage.lift ? LIFT : 0;
function setLift(on) { localStorage.lift = on ? 1 : ""; $("phone").style.setProperty("--lift", `${lifted()}px`); $("liftset").setAttribute("aria-checked", on); layout(); }
$("liftset").onclick = () => setLift(!localStorage.lift);
/* 키 이름을 b로 볼지 #으로 볼지 */
function setSharp(on) { localStorage.sharp = on ? 1 : ""; $("flat").setAttribute("aria-pressed", !on); $("sharp").setAttribute("aria-pressed", !!on); $("signtext").textContent = (on ? SHARP : FLAT).filter(n => n[1]).join(", "); paintTone(); }
$("flat").onclick = () => setSharp(false); $("sharp").onclick = () => setSharp(true);

/* 휴대폰의 뒤로 버튼: 믹서 → 목록 → 나가기로 한 단계씩. 안드로이드는 첫 화면에서 뒤로 가면 앱을 숨기지 않고 닫아서
   재생도 끊기므로, 재생 중에는 먼저 알리고 5초 안에 한 번 더 눌러야 나감 */
const ANDROID = /Android/.test(navigator.userAgent);
let warned = 0;
const sheet = () => ["base", "info", "settings"].find(id => !$(id).hidden); // 위에 있는 것부터
const layered = () => host.open || !!sheet() || !!picking || !!arranging || !!song && !docked() && $("list").hidden || !$("list").hidden && !!listOf(view);
const high = () => layered() || ANDROID && player.playing && !warned;
function up() {
  if (host.open) return host.leave(); if (sheet()) $(sheet()).hidden = true;
  else if (picking || arranging) { picking = arranging = null; if (!busy) hint(""); return paintList(); } else if (song && !docked() && $("list").hidden) return home(); else if (listOf(view)) return showList("lists");
  steps();
}
function warn() { toast("홈 버튼으로 나가면 계속 들려요. 한 번 더 뒤로 가면 앱이 꺼지고 재생도 멈춰요."); warned = setTimeout(() => { warned = 0; steps(); }, 5000); }
/* 기록은 바닥과 그 위 한 칸뿐. 한 번 만든 칸은 다시 만들지 않고 앞으로 가서 씀: 화면을 누르지 않고 새로 만든 칸은
   크롬이 뒤로 버튼에서 건너뛰어서, 뒤로를 이어서 누르면 앱이 꺼짐 */
let above = !!history.state?.below, made = above, moving = false;
function steps() {
  const on = high(); if (moving || on === above) return;
  if (on && !made) { made = above = true; history.pushState({ below: true }, ""); } else { moving = true; on ? history.forward() : history.back(); }
}
addEventListener("popstate", () => {
  const was = above; above = !!history.state?.below;
  if (moving) moving = false; else if (was && !above) { if (layered()) up(); else if (high()) warn(); }
  steps();
});
$("setgo").onclick = async () => {
  $("settings").hidden = false; offer(null); $("awakeset").setAttribute("aria-checked", !localStorage.sleep); steps(); showVersion(); const e = await navigator.storage.estimate?.() ?? {}, used = songs.reduce((n, s) => n + s.bytes, 0);
  $("space").textContent = `곡 ${songs.length}개가 ${used ? size(used) : "0MB"}를 쓰고 있어요.${e.quota ? ` 이 앱은 ${size(Math.max(0, e.quota - e.usage))}까지 더 쓸 수 있어요.` : ""} 곡은 이 기기에만 저장되고, 곡 목록의 ⋯에서 지울 수 있어요.`;
};
/* ---- 다른 기기로 옮기기 ---- */
/* awaited: 옮겨 왔지만 이 기기에 아직 없는 곡의 설정. 그 곡을 불러올 때 붙임. key는 재생목록에서 그 곡이 있는 자리 */
let awaited = []; try { awaited = JSON.parse(localStorage.awaited ?? "[]").map(w => ({ ...songOf(w), key: w.key })).filter(w => w.title && w.key); } catch { /* 처음부터 */ }
const saveAwaited = () => { localStorage.awaited = JSON.stringify(awaited); };
function claim(s) {
  const [w] = pair(awaited, [s]).keys(); if (!w) return;
  wear(s, w, s.frames / RATE); saveSong(s).catch(() => {}); awaited = awaited.filter(x => x !== w); saveAwaited(); settle(w.key, s.id);
}
$("sendgo").onclick = async () => {
  keepNow(); if (!songs.length && !awaited.length) return toast("아직 내보낼 곡이 없어요.");
  const name = `StemMixer ${new Date().toLocaleDateString("sv")}.txt`, file = new File([pack([...songs, ...awaited], lists, base)], name, { type: "text/plain" }), then = "다른 기기의 '가져오기'에서 열어 주세요.";
  if (matchMedia("(pointer: coarse)").matches && navigator.canShare?.({ files: [file] })) try { await navigator.share({ files: [file] }); return toast(`보낸 파일을 ${then}`); } catch (e) { if (e.name === "AbortError") return; }
  const a = make("a"); a.href = URL.createObjectURL(file); a.download = name; a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 60000); toast(`'${name}'로 저장했어요. ${then}`);
};
/* 고른 파일에 무엇이 들었는지 알리고 물어봄 */
let offered = null;
async function offer(file) {
  offered = null; $("takeask").hidden = true; $("takesay").textContent = ""; if (!file) return; let d; try { d = unpack(await file.text()); } catch (e) { $("takesay").textContent = e instanceof MoveError ? e.message : "파일을 읽을 수 없어요. 드라이브의 파일이면 인터넷 연결을 확인하고 다시 골라 주세요."; return; }
  const all = d.songs.filter(Boolean), here = pair(all, songs).size, twins = d.lists.filter(l => lists.some(x => x.name === l.name)).length;
  $("takesay").textContent = [`${d.made ? `${new Date(d.made).toLocaleDateString("ko-KR", { month: "long", day: "numeric" })}에 내보낸 파일이에요. ` : ""}곡 ${all.length}개${d.lists.length ? `, 재생목록 ${d.lists.length}개` : ""}의 설정이 들어 있어요.`,
    here && `이 기기에 있는 ${here}곡은 지금 믹스와 키·템포가 파일의 것으로 바뀌어요. 이름 붙여 저장한 믹스는 남아요.`, here < all.length && `이 기기에 없는 ${all.length - here}곡은 나중에 불러올 때 적용돼요.`, twins && "이름이 같은 재생목록은 파일의 것으로 바뀌어요.", Object.keys(d.base).some(k => d.base[k] !== base[k]) && "기본 볼륨도 파일의 것으로 바뀌어요."].filter(Boolean).join(" ");
  offered = d; $("takeask").hidden = false; $("takeask").scrollIntoView({ block: "nearest" });
}
$("takego").onclick = async () => {
  if (!tablet || !window.showOpenFilePicker) return $("take").click();
  let h; try { [h] = await showOpenFilePicker({ id: "move" }); } catch (e) { return e.name === "AbortError" ? null : $("take").click(); }
  offer({ text: async () => (await h.getFile()).text() });
};
$("take").onchange = () => { const [f] = picked($("take")); if (f) offer(f.file); };
$("takeno").onclick = () => offer(null);
$("takeok").onclick = async () => {
  const d = offered; if (!d) return; offer(null); if (Object.keys(d.base).length) { base = d.base; rebased(); } keepNow();
  const all = d.songs.filter(Boolean), here = pair(all, songs), keys = new Map(), known = (k, title = k.slice(1).split("/").at(-1)) => (songs.find(s => `@${s.from}` === k) ?? songs.find(s => s.title === title))?.id ?? k;
  for (const m of all) {
    const s = here.get(m); if (s) { wear(s, m, s.frames / RATE); saveSong(s).catch(() => {}); keys.set(m, s.id); continue; }
    let key = `@${m.from ?? m.title}`; if (awaited.some(w => w.key === key && w.names.join("\n") !== m.names.join("\n"))) key += ` (${m.names.length}트랙)`; // 같은 곡을 4트랙과 6트랙으로 가지고 있을 때
    awaited = [...awaited.filter(w => w.key !== key), { ...m, key }]; keys.set(m, known(key, m.title));
  }
  for (const l of d.lists) { const items = [...new Set(l.items.map(k => typeof k === "string" ? known(k) : keys.get(d.songs[k])))], old = lists.find(x => x.name === l.name); old ? old.items = items : lists.push({ id: crypto.randomUUID(), name: l.name, items }); }
  saveAwaited(); saveLists(); refresh(); if (song && [...here.values()].includes(song)) { const now = song, at = player.time; song = null; if (await openSong(now, player.playing, { at }) && loop.on && strayed()) go(loop.a); } // song을 비워서 지금 믹스로 덮어쓰지 않게 함
  toast(here.size ? `${here.size}곡에 적용했어요.${here.size < all.length ? ` 나머지 ${all.length - here.size}곡은 불러올 때 적용돼요.` : ""}` : "가져왔어요. 곡을 불러올 때 적용돼요.");
};
function setTheme(dark) {
  document.body.className = dark ? "dark" : ""; $("darkset").setAttribute("aria-checked", dark); localStorage.dark = dark ? 1 : ""; colors = null;
  document.querySelector("meta[name=theme-color]").content = dark ? "#141416" : "#F7F8F9"; draw();
}
$("darkset").onclick = () => setTheme(!document.body.classList.contains("dark"));
/* wide: 휴대폰 가로. dock: 태블릿 가로라서 목록과 믹서를 나란히 */
const docked = () => $("phone").classList.contains("dock"), covered = () => !$("list").hidden && !docked();
function layout() {
  if (document.activeElement?.tagName === "INPUT" && innerWidth === layout.w) return; // 자판이 올라온 것
  layout.w = innerWidth; const land = innerWidth > innerHeight, dock = land && innerWidth >= 960 && innerHeight - lifted() >= 500, was = docked();
  $("phone").classList.toggle("dock", dock); $("phone").classList.toggle("wide", land && !dock);
  if (dock !== was) { if (dock ? localStorage.pane !== "off" : !song || picking || editing) { $("list").hidden = false; paintList(); } else if (song) hideList(); }
  sizeRows(); placeP16(); paint(); draw();
}
addEventListener("resize", layout);

/* ---- P16 연습: 늘 가로. 휴대폰이 세로로 잠겨 있으면 화면을 돌려서 그림 ---- */
const host = window.p16host = {
  open: false, player, RATE, BUCKET, strip,
  get song() { return song; }, get loop() { return loop; }, get dark() { return document.body.classList.contains("dark"); },
  relooped, play, save(state) { if (song) { song.p16 = state; keep(); } }, exit() { showP16(false); }, leave() { const b = host.window?.document.getElementById("leave"); b ? b.click() : showP16(false); }, side: 0,
};
function showP16(on) {
  document.querySelector(".p16")?.remove(); host.open = on; host.window = null; $("app").style.visibility = on ? "hidden" : "";
  if (on) { const f = make("iframe", "p16"); f.title = "P16 연습"; f.src = "p16.html"; $("phone").append(f); placeP16(); f.onload = () => f.contentWindow.focus(); }
  else { listen(); paint(); }
  steps();
}
function placeP16() {
  const f = document.querySelector(".p16"); if (!f) return;
  const css = getComputedStyle($("inset")), room = innerHeight - lifted(), tall = room > innerWidth, w = tall ? room : innerWidth, h = tall ? innerWidth : room;
  host.side = Math.max(...["Top", "Right", "Bottom", "Left"].map(s => parseFloat(css[`padding${s}`]) || 0));
  f.style.width = `${w}px`; f.style.height = `${h}px`; f.style.transform = tall ? "rotate(90deg) translateY(-100%)" : "";
}
$("p16go").onclick = () => showP16(true);

/* ---- 시작 ---- */
if (localStorage.dark) setTheme(true);
async function begin() {
  showTune(!!localStorage.tune); setLift(!!localStorage.lift); setSharp(!!localStorage.sharp);
  if (!isSecureContext || !window.AudioWorkletNode || !navigator.storage?.getDirectory) { $("app").style.visibility = "hidden"; $("openfile").disabled = true; return hint("이 브라우저에서는 쓸 수 없어요. iPhone은 iOS 17 이상의 Safari, Android와 PC는 최신 Chrome에서 열어 주세요.", true); }
  songs = (await allSongs()).sort((a, b) => a.added - b.added); if (!listOf(queue)) queue = ""; showList("songs");
  await player.start(); requestAnimationFrame(frame);
  remembered().then(all => { folders.unshift(...all.map(f => ({ off: [], ...f, songs: null })).filter(f => !folders.some(x => x.name === f.name))); if (all.length) { refresh(); return scan(); } });
  store.call("tidy", { keep: songs.map(s => s.id) }).catch(() => {}); tidyGauge();
  const last = songs.find(s => s.id === localStorage.last); if (last && await openSong(last, false, { at: marked(last) })) hideList();
}
const ready = begin(); ready.then(study, () => {}); ready.catch(e => hint(`시작하지 못했어요. ${e.message}`, true));
window.stemmixer = { player, ready, openFiles, connect, scan, get folders() { return folders; }, get song() { return song; }, get songs() { return songs; }, get lists() { return lists; }, get order() { return order(); }, get busy() { return busy; }, get tracks() { return tracks; } }; // 시험용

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
function showVersion() { showUpdate(); $("version").textContent = `버전 ${VERSION} (${TAG}). 업데이트해도 곡과 믹스는 그대로 있어요.`; }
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
if (sessionStorage.updated) { delete sessionStorage.updated; toast(`새 버전으로 바뀌었어요(${VERSION}).`); }
