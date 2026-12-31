/* 재생목록과 다음 곡 정하기. 재생목록은 [{ id, name, items }]이고,
   items에는 곡의 id나 아직 불러오지 않은 폴더의 곡("@폴더/곡")이 순서대로 들어감 */
import { natural } from "./names.js";

export const readLists = () => { try { const all = JSON.parse(localStorage.lists ?? "[]"); return Array.isArray(all) ? all : []; } catch { return []; } };
export const writeLists = lists => { localStorage.lists = JSON.stringify(lists); };

/* old가 있던 자리에 next를 넣음(없으면 뺌). 같은 곡이 두 번 들어가지 않게 함 */
export const swap = (items, old, ...next) => items.includes(old) ? [...new Set(items.flatMap(x => x === old ? next : [x]))] : items;

/* 화면에 그려 둔 순서(keys)를 지금 목록(items)에 맞춤. 끄는 동안 불러오기가 끝나 이름이 바뀐 곡(turned: 옛 이름 → [새 이름])은 새 이름으로, 빠진 곡은 빼고, 새로 들어온 곡은 뒤에 */
export function catchUp(keys, items, turned) {
  const have = new Set(items), find = (k, deep) => have.has(k) ? [k] : deep ? (turned.get(k) ?? []).flatMap(x => find(x, deep - 1)) : [], out = new Set(keys.flatMap(k => find(k, 3)));
  return [...out, ...items.filter(k => !out.has(k))];
}

/* 지금 곡의 앞이나 뒤 곡. around면 끝에서 처음으로 이어짐 */
export function follow(order, now, step, around = false) {
  const at = order.indexOf(now); if (at < 0) return step > 0 ? order[0] : undefined;
  return order[around ? (at + step + order.length) % order.length : at + step];
}

/* 폴더마다 묶고 순서를 정함. entries: [{ title, dir, spot, added }] (spot: 직접 정한 순서에서 곡을 가리키는 이름)
   how: "name" 이름순(폴더에서 오지 않은 곡이 먼저), "new" 나중에 넣은 폴더가 먼저(폴더 안은 이름순),
   "hand" 직접 정한 순서(hand: { dirs, items: { 폴더: [spot] } }). 거기에 없는 것은 이름순으로 뒤에. more: 곡이 없어도 보일 폴더 */
export const dirOf = from => from ? from.slice(0, Math.max(0, from.lastIndexOf("/"))) : "";
const byDir = (a, b) => (a !== "") - (b !== "") || natural(a, b);
export function shelves(entries, { how = "name", hand = {}, more = [] } = {}) {
  const map = new Map(); for (const e of entries) map.has(e.dir) ? map.get(e.dir).push(e) : map.set(e.dir, [e]); for (const d of more) if (!map.has(d)) map.set(d, []);
  const placed = (all = [], a, b) => { const [x, y] = [a, b].map(v => { const at = all.indexOf(v); return at < 0 ? all.length : at; }); return x - y; }, last = d => map.get(d).reduce((n, e) => Math.max(n, e.added ?? 0), 0), named = (a, b) => natural(a.title, b.title);
  const dirs = [...map.keys()].sort(how === "hand" ? (a, b) => placed(hand.dirs, a, b) || byDir(a, b) : how === "new" ? (a, b) => last(b) - last(a) || byDir(a, b) : byDir);
  return dirs.map(dir => ({ dir, name: dir.split("/").at(-1), entries: map.get(dir).sort(how === "hand" ? (a, b) => placed(hand.items?.[dir], a.spot, b.spot) || named(a, b) : how === "new" && !dir ? (a, b) => (b.added ?? 0) - (a.added ?? 0) || named(a, b) : named) }));
}
