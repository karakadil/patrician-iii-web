// These revisions share the same PE32 image base and file-backed .rdata layout.
const builds = new Set([
  'e710f307c4f54a130e480729e4acaaccf67b436d63c5cc84d89939b08e7fe1ff',
  'fe436dc5f8addc4d3aa437eb48a8bc6415d9ba5577c1027d06db9bb915eddece',
]);

const names = [
  'Зерно', 'Мясо', 'Рыба', 'Пиво', 'Соль', 'Мёд', 'Пряности', 'Вино',
  'Ткань', 'Меха', 'Ворвань', 'Древесина', 'Скобяные изделия', 'Кожа',
  'Шерсть', 'Смола', 'Чугун', 'Пенька', 'Керамика', 'Кирпич',
  'Мечи', 'Луки', 'Арбалеты', 'Карабины',
];

export async function loadEconomyData(bytes) {
  const digest = await crypto.subtle.digest('SHA-256', bytes);
  const sha = Array.from(new Uint8Array(digest), v => v.toString(16).padStart(2, '0')).join('');
  if (!builds.has(sha)) throw new Error('Таблицы цен для этой версии Patrician3.exe не проверены.');
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const floats = (offset, count) => Array.from({length: count}, (_, i) => view.getFloat32(offset + 4*i, true));
  return {
    wares: names.map((name, id) => ({
      id, name,
      basePrice: view.getFloat32(0x273a18 + 4*id, true),
      lotSize: view.getUint8(0x272c14 + id) ? 200 : 2000,
      consumption: Array.from({length: 4}, (_, i) => view.getInt16(0x272860 + 8*id + 2*i, true)),
    })),
    buyFactors: floats(0x2739e8, 5),
    difficultyFactors: floats(0x2739fc, 3),
    sellFactors: floats(0x273a08, 4),
    specialBuyFactor: view.getFloat32(0x273a7c, true),
  };
}
