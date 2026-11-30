const names = new TextDecoder();
const crcTable = Uint32Array.from({length:256}, (_, byte) => {
  for (let bit=0; bit<8; bit++) byte = (byte >>> 1) ^ (byte & 1 ? 0xedb88320 : 0);
  return byte;
});

function invalid() {
  return new Error('Повреждённый или неподдерживаемый ZIP-архив.');
}

async function read(blob, offset, length) {
  const buffer = await blob.slice(offset, offset + length).arrayBuffer();
  if (buffer.byteLength !== length) throw invalid();
  return new DataView(buffer);
}

function checkedStream(source, size, checksum) {
  let written = 0, crc = 0xffffffff;
  return source.pipeThrough(new TransformStream({
    transform(bytes, controller) {
      written += bytes.length;
      if (written > size) throw invalid();
      for (const byte of bytes) crc = (crc >>> 8) ^ crcTable[(crc ^ byte) & 255];
      controller.enqueue(bytes);
    },
    flush() {
      if (written !== size || ((crc ^ 0xffffffff) >>> 0) !== checksum) throw invalid();
    }
  }));
}

export async function zipEntries(archive) {
  const tailSize = Math.min(archive.size, 65557);
  const tail = await read(archive, archive.size - tailSize, tailSize);
  let end = tailSize - 22;
  for (; end >= 0; end--) {
    if (tail.getUint32(end,true) === 0x06054b50 && end + 22 + tail.getUint16(end+20,true) === tailSize) break;
  }
  if (end < 0 || tail.getUint32(end+4,true) !== 0) throw invalid();
  const count = tail.getUint16(end+10,true);
  const length = tail.getUint32(end+12,true), offset = tail.getUint32(end+16,true);
  if (count === 0xffff || tail.getUint16(end+8,true) !== count ||
      length > 32 * 1024 * 1024 || offset + length > archive.size - tailSize + end) throw invalid();
  const directory = await read(archive, offset, length);
  const entries = [];
  let pos = 0;
  for (let i=0; i<count; i++) {
    if (pos + 46 > length || directory.getUint32(pos,true) !== 0x02014b50) throw invalid();
    const flags = directory.getUint16(pos+8,true), method = directory.getUint16(pos+10,true);
    const checksum = directory.getUint32(pos+16,true), packed = directory.getUint32(pos+20,true);
    const size = directory.getUint32(pos+24,true), nameSize = directory.getUint16(pos+28,true);
    const start = directory.getUint32(pos+42,true), nameAt = pos + 46;
    pos = nameAt + nameSize + directory.getUint16(pos+30,true) + directory.getUint16(pos+32,true);
    if (pos > length) throw invalid();
    const name = names.decode(new Uint8Array(directory.buffer,nameAt,nameSize)).replaceAll('\\','/');
    if (!name || name.endsWith('/') || name.startsWith('/') || /[:\0]/.test(name) ||
        name.split('/').some(part => !part || part === '..' || part === '.')) continue;
    entries.push({name,size, async stream() {
      if (flags & 1 || (method !== 0 && method !== 8) || start + 30 > offset) throw invalid();
      const header = await read(archive,start,30);
      if (header.getUint32(0,true) !== 0x04034b50 || header.getUint16(8,true) !== method) throw invalid();
      const data = start + 30 + header.getUint16(26,true) + header.getUint16(28,true);
      if (data + packed > offset) throw invalid();
      const source = archive.slice(data,data+packed).stream();
      return checkedStream(method === 8 ? source.pipeThrough(new DecompressionStream('deflate-raw')) : source,size,checksum);
    }});
  }
  return entries;
}
