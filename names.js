/* 고른 파일들을 곡과 트랙으로 나눔. StemSplitter가 내보낸 "곡 이름 - 파트"를 알아보고, 다른 멀티트랙은 파일 이름을 트랙 이름으로 씀. */
export const MAX_TRACKS = 16;
const PARTS = { vocals: "보컬", drums: "드럼", bass: "베이스", guitar: "기타", piano: "피아노", other6: "나머지", other4: "나머지", other: "나머지", mr: "MR" };
const ORDER = Object.keys(PARTS);
const AUDIO = /\.(mp3|wav|flac|m4a|aac|ogg|opus|aif|aiff|caf|mp4|webm)$/i;
const PLAIN = /\.(wav|flac|aif|aiff|caf)$/i;
const STEM = new RegExp(`^(.+?)\\s+-\\s+(${ORDER.join("|")})(?:\\s*\\(\\d+\\))?$`, "i");

export const natural = new Intl.Collator("ko", { numeric: true, sensitivity: "base" }).compare;
export const isZip = name => /\.zip$/i.test(name);
export const isAudio = name => AUDIO.test(name) && !name.split("/").at(-1).startsWith("._") && !name.startsWith("__MACOSX/");

/* 키를 바꿔도 그대로 둘 트랙: 드럼과 클릭은 음을 옮기면 소리만 나빠짐.
   '드럼+베이스'처럼 다른 것이 섞였을 수 있으면 아님. 이름의 낱말이 모두 아래에 있을 때만 */
const DRUM = new Set("드럼 드럼스 퍼커션 클릭 메트로놈 킥 스네어 drum kick snare hat hihat tom cymbal ride crash overhead perc percussion click metronome shaker tambourine cajon".split(" "));
const ALSO = new Set("hi top bottom left right l r in out room oh kit stereo mono main floor rack live acoustic electronic electric e".split(" "));
export function keepsKey(name) {
  const words = name.toLowerCase().replace(/bass drum/g, "kick").split(/\P{L}+/u).filter(Boolean).map(w => DRUM.has(w) || ALSO.has(w) ? w : w.replace(/s$/, ""));
  return words.some(w => DRUM.has(w)) && words.every(w => DRUM.has(w) || ALSO.has(w));
}

/* 기본 볼륨을 정할 때 쓰는 파트. 트랙 이름에서 하나로 알 수 있을 때만 */
export const KINDS = { vocals: "보컬", drums: "드럼", bass: "베이스", guitar: "기타", piano: "피아노", other: "나머지", mr: "MR" };
const KIND = new Map(Object.entries({ vocals: "보컬 보칼 vocal vox bgv 싱어 코러스 chorus choir", bass: "베이스 bass", guitar: "기타 guitar gtr eg ag", piano: "피아노 piano 건반 key keyboard", other: "나머지 other", mr: "mr inst instrumental 반주" }).flatMap(([k, all]) => all.split(" ").map(w => [w, k])));
export function partOf(name) {
  const words = name.toLowerCase().replace(/bass drum/g, "kick").split(/\P{L}+/u).filter(Boolean).map(w => KIND.has(w) || DRUM.has(w) ? w : w.replace(/s$/, ""));
  if (words.some(w => ["클릭", "메트로놈", "click", "metronome"].includes(w))) return "";
  const found = new Set(words.map(w => DRUM.has(w) ? "drums" : KIND.get(w)).filter(Boolean)); return found.size === 1 ? [...found][0] : "";
}

const groupBy = (list, key) => { const map = new Map(); for (const x of list) { const k = key(x); map.has(k) ? map.get(k).push(x) : map.set(k, [x]); } return [...map.values()]; };

/* files: [{ path, ... }] → [{ title, tracks: [{ name, file }], dropped: [이름] }] */
export function songsIn(files, fallback = "") {
  const read = files.filter(f => isAudio(f.path)).map(file => {
    const path = file.path.normalize("NFC").replaceAll("\\", "/"), cut = path.lastIndexOf("/"), base = path.slice(cut + 1).replace(/\.[^.]+$/, "").trim(), m = STEM.exec(base);
    return { file, base, dir: cut < 0 ? "" : path.slice(0, cut), song: m?.[1], part: m?.[2].toLowerCase() };
  });
  /* 같은 소리를 MP3와 WAV로 둘 다 둔 폴더: 함께 틀면 두 배로 겹치므로 하나만. 압축하지 않은 쪽이 먼저 */
  const single = groupBy(read, f => `${f.dir}/${f.base.toLowerCase()}`).map(all => { const best = all.find(f => PLAIN.test(f.file.path)) ?? all[0]; return { ...best, also: all.filter(f => f !== best).map(f => f.file.path.replaceAll("\\", "/").split("/").at(-1).normalize("NFC")) }; });
  return groupBy(single, f => f.dir).flatMap(inFolder => {
    const stems = groupBy(inFolder.filter(f => f.part), f => f.song.toLowerCase()), rest = [];
    for (const f of inFolder.filter(f => !f.part)) {
      const mine = stems.find(s => f.base.toLowerCase().startsWith(`${s[0].song.toLowerCase()} - `));
      mine ? mine.push(f) : rest.push(f);
    }
    const name = inFolder[0].dir.split("/").at(-1) || fallback;
    return [...stems.map(s => ({ title: s[0].song, tracks: named(s, s[0].song) })), ...others(rest, name)];
  }).map(withoutOverlap).sort((a, b) => natural(a.title, b.title));
}

/* 파트 이름을 모르는 파일들: "곡 - 트랙" 꼴로 여러 곡이면 나누고, 아니면 모두 한 곡 */
function others(files, folder) {
  if (!files.length) return [];
  const byPrefix = groupBy(files, f => f.base.includes(" - ") ? f.base.slice(0, f.base.indexOf(" - ")) : "");
  if (byPrefix.length > 1 && byPrefix.every(g => g.length > 1 && g[0].base.includes(" - "))) return byPrefix.flatMap(g => others(g, ""));
  if (files.length === 1) return [{ title: files[0].base, tracks: [{ name: files[0].base, file: files[0].file, also: files[0].also }] }];
  const start = shared(files.map(f => f.base)), title = folder || start.replace(/[\s\-_.]+$/, "") || `${files.map(f => f.base).sort(natural)[0]} 외 ${files.length - 1}개`;
  return [{ title, tracks: named(files, "", start) }];
}
/* 모두에게 똑같은 앞부분. 낱말 중간에서 자르지 않음 */
function shared(names) {
  let n = 0; while (n < names[0].length && names.every(x => x[n] === names[0][n])) n++;
  const cut = /^.*(?: - |_)/.exec(names[0].slice(0, n)); return cut ? cut[0] : "";
}
function named(files, song, start = "") {
  const rank = f => f.part ? ORDER.indexOf(f.part) : 99;
  const list = [...files].sort((a, b) => rank(a) - rank(b) || natural(a.base, b.base));
  const numbered = list.length > 1 && list.every(f => f.part || /^\d+[\s._-]+\D/.test(f.base.slice(start.length)));
  return list.map(f => {
    const own = song ? f.base.slice(song.length + 3) : f.base.slice(start.length);
    return { name: f.part ? PARTS[f.part] : (numbered ? own.replace(/^\d+[\s._-]+/, "") : own) || f.base, part: f.part, file: f.file, also: f.also };
  });
}
/* 다른 파트를 더한 파일(MR, Other4)을 그 파트들과 함께 틀면 소리가 겹치므로 뺌 */
function withoutOverlap(song) {
  const has = new Set(song.tracks.map(t => t.part)), some = (...p) => p.some(x => has.has(x));
  const extra = t => t.part === "mr" && some("drums", "bass", "guitar", "piano", "other6", "other4", "other") || t.part === "other4" && some("guitar", "piano", "other6");
  return { title: song.title, dropped: [...song.tracks.filter(extra).map(t => t.part === "mr" ? "MR" : "Other4"), ...song.tracks.flatMap(t => t.also ?? [])], tracks: song.tracks.filter(t => !extra(t)).map(({ name, file }) => ({ name, file })) };
}
