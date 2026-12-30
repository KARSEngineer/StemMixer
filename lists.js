/* 재생목록과 다음 곡 정하기. 재생목록은 [{ id, name, items }]이고,
   items에는 곡의 id나 아직 불러오지 않은 폴더의 곡("@폴더/곡")이 순서대로 들어감 */
import { natural } from "./names.js";

export const readLists = () => { try { const all = JSON.parse(localStorage.lists ?? "[]"); return Array.isArray(all) ? all : []; } catch { return []; } };
export const writeLists = lists => { localStorage.lists = JSON.stringify(lists); };

/* old가 있던 자리에 next를 넣음(없으면 뺌). 같은 곡이 두 번 들어가지 않게 함 */
export const swap = (items, old, ...next) => items.includes(old) ? [...new Set(items.flatMap(x => x === old ? next : [x]))] : items;

/* 지금 곡의 앞이나 뒤 곡. around면 끝에서 처음으로 이어짐 */
export function follow(order, now, step, around = false) {
  const at = order.indexOf(now); if (at < 0) return step > 0 ? order[0] : undefined;
  return order[around ? (at + step + order.length) % order.length : at + step];
}

/* 고르는 화면: 폴더마다 묶고 이름 순서로. 폴더에서 오지 않은 곡이 먼저 */
export const dirOf = from => from ? from.slice(0, Math.max(0, from.lastIndexOf("/"))) : "";
export const byDir = (a, b) => (a !== "") - (b !== "") || natural(a, b);
export function shelves(entries) {
  const map = new Map(); for (const e of entries) map.has(e.dir) ? map.get(e.dir).push(e) : map.set(e.dir, [e]);
  return [...map].sort(([a], [b]) => byDir(a, b)).map(([dir, inside]) => ({ dir, name: dir.split("/").at(-1), entries: inside.sort((a, b) => natural(a.title, b.title)) }));
}
