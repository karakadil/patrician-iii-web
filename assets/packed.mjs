// Little-endian bitstream used by the Ascaron route, save and image formats.
// The stored match distance is a bucket followed by the low bits of the distance.
export function unpackStream(bytes, byteOffset, length) {
  if (!Number.isSafeInteger(length) || length < 0 || length > 64 * 1024 * 1024)
    throw new RangeError('Недопустимый размер распакованных данных');
  let bit = byteOffset * 8;
  function readBits(width) {
    if (bit + width > bytes.length * 8) throw new Error('Обрыв сжатого потока');
    let result = 0;
    let consumed = 0;
    while (consumed < width) {
      const shift = bit % 8;
      const count = Math.min(8 - shift, width - consumed);
      result += ((bytes[Math.floor(bit / 8)] >>> shift) & (2 ** count - 1)) * 2 ** consumed;
      bit += count;
      consumed += count;
    }
    return result;
  }
  const output = new Uint8Array(length);
  for (let i = 0; i < length;) {
    if (readBits(1) === 0) {
      output[i++] = readBits(8);
      continue;
    }
    const width = readBits(3) + 1;
    const distance = 2 ** width - 1 + readBits(width);
    let count = 2;
    for (let bits = 2; ; bits++) {
      const part = readBits(bits);
      count += part;
      if (count > length - i || distance > i) throw new Error('Некорректная ссылка в сжатом потоке');
      if (part < 2 ** bits - 1) break;
    }
    for (let end = i + count; i < end; i++) output[i] = output[i - distance];
  }
  return { bytes: output, end: Math.ceil(bit / 8) };
}

export function unpackFile(bytes) {
  const length = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength).getInt32(0, true);
  if (length >= 0) return unpackStream(bytes, 4, length).bytes;
  if (-length !== bytes.length - 4) throw new Error('Неверная длина несжатых данных');
  return bytes.subarray(4);
}
