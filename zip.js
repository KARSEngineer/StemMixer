/* ZIP 목록만 먼저 읽고, 파일은 필요할 때 하나씩 풂 */
const u16 = (v, i) => v.getUint16(i, true), u32 = (v, i) => v.getUint32(i, true);
const view = async (blob, from, to) => new DataView(await blob.slice(from, to).arrayBuffer());

function nameOf(bytes, marked) {
  try { return new TextDecoder("utf-8", { fatal: true }).decode(bytes); } catch { if (marked) return new TextDecoder().decode(bytes); }
  return new TextDecoder("euc-kr").decode(bytes); // Windows가 만든 한글 이름
}

export async function filesInZip(zip) {
  const start = Math.max(0, zip.size - 65557), tail = await view(zip, start, zip.size);
  let end = tail.byteLength - 22; while (end >= 0 && u32(tail, end) !== 0x06054b50) end--;
  if (end < 0) throw new Error("열 수 없는 ZIP이에요. 파일이 손상됐을 수 있어요.");
  const size = u32(tail, end + 12), at = u32(tail, end + 16), count = u16(tail, end + 10);
  if (at === 0xffffffff || count === 0xffff) throw new Error("ZIP이 너무 커요(4GB까지). 풀어서 파일을 골라 주세요.");
  const list = await view(zip, at, at + size), files = [];
  for (let i = 0, p = 0; i < count && p + 46 <= list.byteLength; i++) {
    const flags = u16(list, p + 8), method = u16(list, p + 10), packed = u32(list, p + 20), n = u16(list, p + 28), head = u32(list, p + 42);
    const path = nameOf(new Uint8Array(list.buffer, p + 46, n), flags & 0x800);
    if (!path.endsWith("/")) files.push({ path, mark: `${u32(list, p + 16)}`, bytes: () => unpack(zip, { flags, method, packed, head }) });
    p += 46 + n + u16(list, p + 30) + u16(list, p + 32);
  }
  return files;
}

async function unpack(zip, { flags, method, packed, head }) {
  if (flags & 1) throw new Error("암호가 걸린 ZIP은 열 수 없어요.");
  if (method !== 0 && method !== 8) throw new Error("이 방식으로 압축한 ZIP은 열 수 없어요. 풀어서 파일을 골라 주세요.");
  const local = await view(zip, head, head + 30), from = head + 30 + u16(local, 26) + u16(local, 28), body = zip.slice(from, from + packed);
  return method === 0 ? body.arrayBuffer() : new Response(body.stream().pipeThrough(new DecompressionStream("deflate-raw"))).arrayBuffer();
}
