/* 저장해 둔 소리를 읽어서 키와 BPM을 알아냄. 재생과 다른 작업 스레드라서 듣는 데 영향이 없음 */
import { CHUNK } from "./worklet.js";
import { analyze } from "./analyze.js";

const PART = CHUNK * 4; // store-worker.js의 저장 모양과 같음

async function study({ id, names, frames, powers }) {
  const songs = await (await navigator.storage.getDirectory()).getDirectoryHandle("songs"), file = await (await songs.getFileHandle(`${id}.pcm`)).getFile(), n = names.length;
  /* 고른 트랙들을 더한 소리 [from, from + count) */
  const read = async (list, from, count) => {
    const out = new Float32Array(count), lo = Math.min(...list), hi = Math.max(...list), first = Math.floor(from / CHUNK), last = Math.ceil((from + count) / CHUNK);
    await Promise.all(Array.from({ length: last - first }, async (_, k) => {
      const c = first + k, bytes = await file.slice((c * n + lo) * PART, (c * n + hi + 1) * PART).arrayBuffer(), data = new Int16Array(bytes, 0, bytes.byteLength >> 1), a = Math.max(0, from - c * CHUNK), b = Math.min(CHUNK, from + count - c * CHUNK);
      for (const t of list) for (let i = a, p = ((t - lo) * CHUNK + a) * 2, o = c * CHUNK + a - from, end = Math.min(b, a + (data.length - p >> 1)); i < end; i++, p += 2) out[o++] += (data[p] + data[p + 1]) / 65536;
    }));
    return out;
  };
  return analyze({ names, powers, frames }, read);
}
onmessage = ({ data }) => study(data).then(found => postMessage({ id: data.id, found }), e => postMessage({ id: data.id, error: `${e.name}: ${e.message}` }));
