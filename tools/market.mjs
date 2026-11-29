import {readFile} from 'node:fs/promises';
import {parseArgs} from 'node:util';
import {unpackFile} from '../assets/packed.mjs';
import {loadEconomyData} from '../engine/economy-data.mjs';
import {readTownSave} from '../engine/town-state.mjs';
import {quoteTrade} from '../simulation/market.mjs';

const usage = 'node tools/market.mjs <Patrician3.exe> <партия.pat> [--town ID] [--ware ID] [--lots N] [--json]';

function integer(text, min, max, label) {
  const n = Number(text);
  if (!/^\d+$/.test(text) || !Number.isSafeInteger(n) || n < min || n > max)
    throw new Error(`Некорректное значение ${label} (от ${min} до ${max}).`);
  return n;
}

async function main() {
  const {values, positionals} = parseArgs({allowPositionals: true, options: {
    town: {type:'string'}, ware: {type:'string'}, lots: {type:'string', default:'1'},
    json: {type:'boolean'}, help: {type:'boolean'},
  }});
  if (values.help) return console.log(usage);
  if (positionals.length !== 2) throw new Error(usage);
  const [exe, save] = await Promise.all(positionals.map(path => readFile(path)));
  const data = await loadEconomyData(exe);
  const {towns, date, difficulty} = readTownSave(unpackFile(save));
  const lots = integer(values.lots, 1, 1_000_000, '--lots');
  const wareFilter = values.ware === undefined ? null : integer(values.ware, 0, 23, '--ware');
  if (values.town === undefined && (wareFilter !== null || values.lots !== '1'))
    throw new Error('Укажите --town ID для просмотра товаров.');
  const rows = [];
  if (values.town === undefined) {
    for (const t of towns) rows.push({id:t.id, town:t.name, population:t.population, marketOpen:t.marketOpen});
  } else {
    const townId = integer(values.town, 0, 39, '--town');
    const town = towns.find(t => t.id === townId);
    if (!town) throw new Error('Этот город отсутствует в сохранении.');
    for (const ware of data.wares) {
      if (wareFilter !== null && ware.id !== wareFilter) continue;
      const stock = town.stock[ware.id];
      const amount = lots * ware.lotSize;
      const order = {wareId:ware.id, stock, amount, difficulty, marketOpen:town.marketOpen,
        thresholds:town.thresholds[ware.id], specialWareId:town.specialWareId};
      rows.push({
        town:town.name, wareId:ware.id, ware:ware.name, stock, lotSize:ware.lotSize,
        production:town.production[ware.id], citizenUse:town.citizenConsumption[ware.id],
        businessUse:town.businessConsumption[ware.id], amount,
        buy:quoteTrade(data, {...order, direction:'buy'}), sell:quoteTrade(data, {...order, direction:'sell'}),
      });
    }
  }
  if (values.json) console.log(JSON.stringify({date,difficulty,rows}, null, 2));
  else {
    console.log(`${date.day}.${date.month}.${date.year} · Торговая сложность ${difficulty} · Внутренние единицы товара`);
    console.table(rows);
  }
}

main().catch(error => { console.error(error.message); process.exitCode = 1; });
