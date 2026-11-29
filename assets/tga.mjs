// True-colour Targa, including the packetised form and both origin axes.
export function decodeTga(bytes) {
  const v = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const width = v.getUint16(12,true), height = v.getUint16(14,true);
  const type = bytes[2], depth = bytes[16], flags = bytes[17];
  if (bytes[1] || ![2,10].includes(type) || ![24,32].includes(depth) ||
      !width || !height || width*height > 16000000 || (flags & 192)) throw new Error('Неподдерживаемый TGA');
  let cursor = 18 + bytes[0], i = 0;
  const data = new Uint8ClampedArray(width*height*4);
  while (i < width * height) {
    const packet = type === 10 ? bytes[cursor++] : 0;
    const run = (packet & 127) + 1, stride = depth / 8;
    const repeat = Boolean(packet & 128);
    if (cursor + stride*(repeat ? 1 : run) > bytes.length || i + run > width*height)
      throw new Error('Обрыв данных TGA');
    for (let k = 0; k < run; k++, i++) {
      const col = i % width, row = Math.floor(i/width);
      const x = flags & 16 ? width - 1 - col : col;
      const y = flags & 32 ? row : height - 1 - row;
      const p = 4*(y*width + x), s = cursor + (repeat ? 0 : k*stride);
      data[p] = bytes[s+2]; data[p+1] = bytes[s+1]; data[p+2] = bytes[s];
      data[p+3] = stride === 4 && (flags & 15) ? bytes[s+3] : 255;
    }
    cursor += (repeat ? 1 : run)*stride;
  }
  return {width,height,data};
}
