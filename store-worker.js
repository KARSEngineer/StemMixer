/* 곡의 소리를 기기 안(OPFS)에 두고 필요한 만큼만 읽음.
   곡마다 파일 하나: 덩어리 순서로, 덩어리 안에서는 트랙 순서로 16비트 스테레오를 이어 둠.
   그래서 재생할 때 모든 트랙을 한 번에 읽음. */
import { BUCKET, CHUNK } from "./worklet.js";

const PART = CHUNK * 4; // 트랙 하나의 덩어리 크기(바이트)
let mixer = null, now = null, writing = null;

const folder = async () => (await navigator.storage.getDirectory()).getDirectoryHandle("songs", { create: true });
const close = async s => { if (s) { await s.handle.flush(); await s.handle.close(); } };
const pcm = x => { const v = Math.round(x * 32768); return v > 32767 ? 32767 : v < -32768 ? -32768 : v; };
const access = async (id, create) => (await (await folder()).getFileHandle(`${id}.pcm`, { create })).createSyncAccessHandle();

const ops = {
  connect({ port }) { mixer = port; mixer.onmessage = ({ data }) => read(data); },
  async open({ song, gen, tracks }) {
    if (now?.song !== song) { await close(now); now = null; now = { song, handle: await access(song, false) }; }
    now.gen = gen; now.tracks = tracks;
  },
  async create({ song, tracks }) { await ops.abort(); writing = { song, tracks, handle: await access(song, true) }; writing.handle.truncate(0); },
  /* 풀린 소리를 16비트로 바꿔서 씀. first: 첫 덩어리의 번호. 파형을 그릴 크기를 돌려줌 */
  write({ track, first, L, R = L }) {
    const n = L.length, part = new Int16Array(CHUNK * 2), peaks = new Uint8Array(Math.ceil(n / BUCKET));
    for (let c = 0; c * CHUNK < n; c++) {
      const from = c * CHUNK, to = Math.min(n, from + CHUNK); if (to - from < CHUNK) part.fill(0);
      for (let i = from, o = 0; i < to; i++) { part[o++] = pcm(L[i]); part[o++] = pcm(R[i]); }
      if (writing.handle.write(part, { at: ((first + c) * writing.tracks + track) * PART }) !== PART) throw new DOMException("disk full", "QuotaExceededError");
    }
    for (let b = 0; b < peaks.length; b++) {
      let sum = 0; const from = b * BUCKET, to = Math.min(n, from + BUCKET);
      for (let i = from; i < to; i += 4) sum += L[i] * L[i] + R[i] * R[i];
      peaks[b] = Math.min(255, Math.round(Math.sqrt(sum / ((to - from) / 4 * 2)) * 512));
    }
    return peaks;
  },
  async finish() { const size = writing.handle.getSize(); await close(writing); writing = null; return size; },
  async abort() { if (writing) { const { song } = writing; await close(writing).catch(() => {}); writing = null; await ops.remove({ song }); } },
  async remove({ song }) {
    if (now?.song === song) { await close(now); now = null; }
    await (await folder()).removeEntry(`${song}.pcm`).catch(e => { if (e.name !== "NotFoundError") throw e; });
  },
  /* 가져오다 꺼져서 목록에 없는 소리를 지움 */
  async tidy({ keep }) {
    for await (const name of (await folder()).keys()) { const song = name.replace(".pcm", ""); if (!keep.includes(song)) await ops.remove({ song }).catch(() => {}); } // 불러오는 중인 파일은 잠겨 있어서 지워지지 않음. 나머지는 계속 지움
  },
};

function read({ gen, need }) {
  if (now?.gen !== gen) return;
  for (const index of need) {
    const data = new Int16Array(CHUNK * 2 * now.tracks);
    now.handle.read(data, { at: index * now.tracks * PART });
    mixer.postMessage({ gen, index, data }, [data.buffer]);
  }
}

let line = Promise.resolve();
onmessage = ({ data: m }) => {
  line = line.then(() => ops[m.op](m)).then(value => postMessage({ id: m.id, value }), e => postMessage({ id: m.id, error: { name: e.name, message: e.message } }));
};
