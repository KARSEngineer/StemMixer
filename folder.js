/* 기기의 폴더들을 연결해 두고 그 안의 곡 이름을 읽음. 소리를 불러오는 것은 app.js */
import { isAudio, isZip, natural, songsIn } from "./names.js";
const DEEP = 4, MOST = 4000; // 저장소를 통째로 골라도 멈추지 않게

/* 폴더 기억하기. 곡 목록(stemmixer)과 따로 두어 옛 버전이 열려 있어도 막히지 않음 */
const db = () => new Promise((yes, no) => { const r = indexedDB.open("stemmixer-folder", 1); r.onupgradeneeded = () => r.result.createObjectStore("kept"); r.onsuccess = () => yes(r.result); r.onerror = () => no(r.error); });
const on = async (mode, use) => { const d = await db(); try { const t = d.transaction("kept", mode), r = use(t.objectStore("kept")); return await new Promise((yes, no) => { t.oncomplete = () => yes(r.result); t.onabort = t.onerror = () => no(t.error); }); } finally { d.close(); } };
/* [{ name, handle, off, rest }]. 1.5.0까지는 폴더 하나만 "folder"에 있었음 */
export const remembered = async () => { try { const one = await on("readonly", s => s.get("folder")); return await on("readonly", s => s.get("folders")) ?? (one ? [{ name: one.name, handle: one }] : []); } catch { return []; } };
export const remember = all => on("readwrite", s => { s.delete("folder"); return s.put(all, "folders"); }).catch(() => {});

export async function allowed(handle, ask = false) {
  if (!handle.queryPermission) return true;
  return await handle.queryPermission({ mode: "read" }) === "granted" || ask && await handle.requestPermission({ mode: "read" }).catch(() => "") === "granted";
}

export async function filesUnder(handle, name = handle.name) {
  const files = [];
  const walk = async (dir, path, deep) => {
    const inside = [];
    for await (const e of dir.values()) {
      if (e.kind === "directory") { if (deep < DEEP && !e.name.startsWith(".")) inside.push(e); }
      else if ((isAudio(e.name) || isZip(e.name)) && files.length < MOST) files.push({ path: path + e.name, open: () => e.getFile() });
    }
    for (const e of inside) if (files.length < MOST) await walk(e, `${path}${e.name}/`, deep + 1);
  };
  await walk(handle, `${name}/`, 0); return files;
}

/* 폴더 안의 곡. ZIP은 열어 보지 않고 한 줄로 */
export function songsInside(files) {
  const dir = p => p.slice(0, Math.max(0, p.lastIndexOf("/"))), songs = songsIn(files).map(s => ({ ...s, dir: dir(s.tracks[0].file.path) }));
  for (const f of files) if (isZip(f.path)) songs.push({ title: f.path.split("/").at(-1).normalize("NFC"), zip: f, dir: dir(f.path) });
  return songs.map(s => ({ ...s, from: `${s.dir}/${s.title}`.normalize("NFC") })).sort((a, b) => natural(a.dir, b.dir) || natural(a.title, b.title));
}
