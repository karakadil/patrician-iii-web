import {gameDate} from './time.mjs';

const townNames = [
  'Эдинбург','Ньюкасл','Скарборо','Бостон','Лондон','Брюгге','Харлем','Харлинген',
  'Гронинген','Кёльн','Бремен','Рибе','Гамбург','Фленсбург','Любек','Росток',
  'Берген','Ставангер','Тёнсберг','Осло','Ольборг','Гётеборг','Нествед','Мальмё',
  'Охус','Стокгольм','Висбю','Хельсинки','Штеттин','Рюгенвальде','Гданьск','Торунь',
  'Кёнигсберг','Мемель','Виндава','Рига','Пернау','Ревель','Ладога','Новгород',
];

// Read the economy subrecords of the v0x85 writer. Variable-length town tails
// and unrelated world records stay opaque; this view cannot serialize a save.
export function readTownSave(bytes) {
  const invalid = () => new Error('Структура этого сохранения Patrician III не поддерживается.');
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const u16 = at => view.getUint16(at, true);
  const u32 = at => view.getUint32(at, true);
  const i32 = at => view.getInt32(at, true);
  const vector = (at, n=24) => Array.from({length:n}, (_, i) => i32(at+4*i));
  if (bytes.length < 0xd0 || u16(0) !== 0xaffe || u16(2) !== 0x85 || u32(0x5c) !== 0xaffe) throw invalid();
  const count = u32(0x66);
  const ticks = u32(0x78);
  const date = gameDate(ticks);
  if (count < 1 || count > townNames.length || date.year !== u16(0x62) ||
      date.month !== bytes[0x61]+1 || date.day !== bytes[0x60]) throw invalid();
  const ids = bytes.slice(0x80, 0x80+count);
  if (new Set(ids).size !== count || ids.some(id => id >= townNames.length)) throw invalid();

  const towns = [];
  let marker = 0x126;
  for (const id of ids) {
    const start = marker+1;
    const index = towns.length;
    if (bytes[marker] !== 0x7f || bytes[start+0x2c0] !== index || bytes[start+0x2c1] !== id ||
        bytes[start+0x6d4] !== 0x7f || bytes[start+0x6e9] !== 0x7f) throw invalid();
    const city = start+0x6ea;
    if (city+2 > bytes.length) throw invalid();
    const grid = city+0x44+8*u16(city);
    if (grid+8 > bytes.length) throw invalid();
    const next = grid+0x64+u32(grid)*u32(grid+4);
    const finance = next+1+0x1a+1;
    if (bytes[next] !== 0x7f || bytes[finance-1] !== 0x7f || bytes[finance+0x88] !== 0x7f) throw invalid();
    const tail = finance+0x89+21*16;
    if (tail+0x55 > bytes.length) throw invalid();
    // The writer stores the list length right before its 16-byte supply nodes.
    marker = tail+0x55+16*u16(tail+0x53);
    towns.push({
      index, id, name: townNames[id], population: i32(start+0x2d4), citizens: vector(start+0x2d8,4),
      stock: vector(start+4), businessConsumption: vector(start+0x64), production: vector(start+0xc4),
      citizenConsumption: vector(start+0x310), thresholds: Array.from({length:24}, (_, i) => vector(start+0x4f0+16*i,4)),
      marketOpen: (u32(city+17) & 0x100) !== 0, specialWareId: bytes[finance+0x1c],
      flags: u32(start+0x2c8), famineCounter: bytes[start+0x2c3],
    });
  }
  const matrixEnd = marker+count*count;
  if (matrixEnd+4 > bytes.length || u32(matrixEnd) !== 0xf4f3f2f1) throw invalid();
  return {ticks, date, towns, difficulty: Math.min(bytes[0x14], 2)};
}
