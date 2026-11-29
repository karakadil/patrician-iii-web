import { unpackFile } from './packed.mjs';

const latin = new TextDecoder('windows-1252');
const view = b => new DataView(b.buffer, b.byteOffset, b.byteLength);

export function readMap(bytes) {
  const raw = unpackFile(bytes);
  const v = view(raw);
  const count = v.getUint32(0, true);
  if (!count || count > 40 || v.getUint16(4, true) !== 0xaffe)
    throw new Error('Неизвестный формат GMF');
  const cities = 9 + count * 9;
  const names = latin.decode(raw.subarray(cities + count * 2)).split('\0');
  if (names.length !== 41 || names.pop() !== '' || names.some(n => !n))
    throw new Error('Повреждена таблица названий GMF');
  const seen = new Set();
  return Array.from({length: count}, (_, i) => {
    const id = raw[cities + i];
    if (id >= names.length || seen.has(id)) throw new Error('Некорректный номер города GMF');
    seen.add(id);
    return {id, name: names[id], layout: raw[cities + count + i]};
  });
}

export function readPorts(bytes) {
  const ports = new Map();
  let port;
  for (const line of latin.decode(bytes).split(/\r?\n/)) {
    const section = line.trim().match(/^\[Stadt(\d+)\]$/i);
    if (section) { port = {}; ports.set(Number(section[1]), port); continue; }
    const field = line.trim().match(/^(\w+)\s*=\s*(.*?)\s*$/);
    if (port && field) port[field[1].toLowerCase()] = field[2];
  }
  return ports;
}

export function readTown(bytes) {
  const v = view(bytes);
  const width = v.getUint32(2, true), height = v.getUint32(6, true);
  if (v.getUint16(0, true) !== 256 || !width || !height ||
      width * height > 1000000 || 26 + width * height * 8 !== bytes.length)
    throw new Error('Неизвестная карта TOWN');
  const layers = [new Uint32Array(width * height), new Uint32Array(width * height)];
  let offset = 10;
  for (const layer of layers) for (let i = 0; i < layer.length; i++, offset += 4) layer[i] = v.getUint32(offset, true);
  return {width, height, layers};
}

export function readTile(bytes) {
  const v = view(bytes);
  if (v.getUint16(0, true) !== 0x5200) throw new Error('Неизвестный тайл LET');
  const cols = v.getUint32(28, true), rows = v.getUint32(32, true);
  const pathOffset = 40 + 4 * v.getUint32(36, true) + (cols + rows - 1) * 16;
  const length = v.getUint32(pathOffset, true);
  const end = pathOffset + 4 + length;
  if (!cols || !rows || !length || end > bytes.length || bytes[end - 1] !== 0)
    throw new Error('Повреждена ссылка LET на текстуру');
  const path = latin.decode(bytes.subarray(pathOffset + 4, end - 1)).replaceAll('\\','/').toLowerCase();
  return {id:v.getUint16(2,true), cols, rows, sx:v.getUint32(12,true), sy:v.getUint32(16,true),
    w:v.getUint32(20,true), h:v.getUint32(24,true), path};
}
