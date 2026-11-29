// The retail Russian add-on uses the default VCDIFF table (RFC 3284 §5.6),
// source windows and xdelta3 Adler-32 checksums. Only accept that exact patch.
const patchHash = 'db17c523e55a62c6fc883dd310dc95ea780f5c44850821eecc02cebee83b86eb';
const invalid = () => new Error('Русский патч не соответствует английскому архиву игры.');

class Reader {
  constructor(bytes) { this.bytes = bytes; this.at = 0; }
  byte() {
    if (this.at >= this.bytes.length) throw invalid();
    return this.bytes[this.at++];
  }
  number() {
    let value = 0, b;
    do {
      b = this.byte();
      value = value * 128 + (b & 127);
      if (value > 0xffffffff) throw invalid();
    } while (b & 128);
    return value;
  }
  take(size) {
    if (this.at + size > this.bytes.length) throw invalid();
    this.at += size;
    return this.bytes.subarray(this.at - size, this.at);
  }
}

function instructions() {
  const codes = [[['run', 0]]];
  for (let n = 0; n <= 17; n++) codes.push([['add', n]]);
  for (let mode = 0; mode < 9; mode++)
    for (const n of [0,4,5,6,7,8,9,10,11,12,13,14,15,16,17,18]) codes.push([['copy', n, mode]]);
  for (let mode = 0; mode < 9; mode++)
    for (let add = 1; add <= 4; add++)
      for (let copy = 4; copy <= (mode < 6 ? 6 : 4); copy++)
        codes.push([['add', add], ['copy', copy, mode]]);
  for (let mode = 0; mode < 9; mode++) codes.push([['copy', 4, mode], ['add', 1]]);
  return codes;
}
const table = instructions();

function decodeWindow(source, target, data, inst, addresses) {
  const near = new Uint32Array(4), same = new Uint32Array(768);
  let pos = 0, slot = 0;
  while (pos < target.length) {
    for (const [kind, fixedSize, mode] of table[inst.byte()]) {
      let size = fixedSize || inst.number();
      if (!size || pos + size > target.length) throw invalid();
      if (kind === 'add') {
        target.set(data.take(size), pos);
      } else if (kind === 'run') {
        target.fill(data.byte(), pos, pos + size);
      } else {
        const here = source.length + pos;
        let addr;
        if (mode === 0) addr = addresses.number();
        else if (mode === 1) addr = here - addresses.number();
        else if (mode < 6) addr = near[mode - 2] + addresses.number();
        else addr = same[(mode - 6) * 256 + addresses.byte()];
        if (addr < 0 || addr >= here) throw invalid();
        near[slot] = addr;
        slot = (slot + 1) % near.length;
        same[addr % same.length] = addr;
        if (addr < source.length) {
          const n = Math.min(size, source.length - addr);
          target.set(source.subarray(addr, addr + n), pos);
          pos += n; size -= n; addr += n;
        }
        // Copies inside the target may overlap their own output.
        for (let i = 0; i < size; i++) target[pos + i] = target[addr - source.length + i];
      }
      pos += size;
    }
  }
  if ([data, inst, addresses].some(r => r.at !== r.bytes.length)) throw invalid();
}

function adler32(bytes) {
  let a = 1, b = 0;
  for (let start = 0; start < bytes.length; start += 5552) {
    const end = Math.min(start + 5552, bytes.length);
    for (let i = start; i < end; i++) { a += bytes[i]; b += a; }
    a %= 65521; b %= 65521;
  }
  return b * 65536 + a;
}

export async function* russianWindows(base, patch) {
  if (patch.size !== 7949126) throw invalid();
  const bytes = new Uint8Array(await patch.arrayBuffer());
  const hash = new Uint8Array(await crypto.subtle.digest('SHA-256', bytes));
  if (Array.from(hash, b => b.toString(16).padStart(2, '0')).join('') !== patchHash) throw invalid();
  const r = new Reader(bytes);
  r.take(5); // VCDIFF header with application header, verified by digest.
  r.take(r.number());
  while (r.at < bytes.length) {
    if (r.byte() !== 5) throw invalid();
    const length = r.number(), offset = r.number();
    if (offset + length > base.size) throw invalid();
    const encoded = r.number(), end = r.at + encoded;
    const target = new Uint8Array(r.number());
    if (r.byte() !== 0) throw invalid();
    const dataLen = r.number(), instLen = r.number(), addrLen = r.number();
    const check = r.take(4);
    const source = new Uint8Array(await base.slice(offset, offset + length).arrayBuffer());
    decodeWindow(source, target, new Reader(r.take(dataLen)), new Reader(r.take(instLen)), new Reader(r.take(addrLen)));
    if (r.at !== end || adler32(target) !== new DataView(check.buffer, check.byteOffset, 4).getUint32(0)) throw invalid();
    yield target;
  }
}
