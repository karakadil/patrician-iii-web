import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {join} from 'node:path';
import {unpackFile} from '../assets/packed.mjs';
import {gameDate, townAtTick} from '../engine/time.mjs';
import {loadEconomyData} from '../engine/economy-data.mjs';
import {readTownSave} from '../engine/town-state.mjs';
import {quoteTrade} from '../simulation/market.mjs';

test('365-day calendar and the two staggered town update slots', () => {
  assert.deepEqual(gameDate(365*256-1), {year:0,month:12,day:31});
  assert.deepEqual(gameDate(365*256), {year:1,month:1,day:1});
  assert.equal(townAtTick(3,40),32);
  assert.equal(townAtTick(3,24),null);
  assert.equal(townAtTick(7,24),0);
  const seen = Array.from({length:256}, (_, tick) => townAtTick(tick,40)).filter(t => t !== null);
  assert.equal(seen.length,40);
  assert.equal(new Set(seen).size,40);
});

test('market prices across all five bands, special ware and quantity boundaries', () => {
  const data = {wares:[{lotSize:200,basePrice:1}], buyFactors:[4,1.5,1,.8,.6].map(Math.fround),
    difficultyFactors:[2.2,2,1.8].map(Math.fround), sellFactors:[1.4,1,.7,.5].map(Math.fround),
    specialBuyFactor:Math.fround(1.15)};
  const order = {direction:'buy',wareId:0,amount:5000,stock:5000,thresholds:[1000,2000,3000,4000],
    marketOpen:true,specialWareId:255,difficulty:1};
  const quote = changes => quoteTrade(data, {...order, ...changes});
  assert.equal(quote({}),6200);
  assert.equal(quote({amount:6000}),10200);
  assert.equal(quote({amount:200,stock:4200,specialWareId:0}),120);
  assert.equal(quote({amount:1000,stock:1000,specialWareId:0}),3162);
  // Storing the four sloping bands in binary32 puts the sum just below 4850.
  assert.equal(quote({direction:'sell',stock:0,amount:5000}),4849);
  assert.equal(quote({marketOpen:false}),0);
  assert.equal(quote({stock:199}),0);
  assert.equal(quote({amount:0}),0);
});

test('unsupported binary and truncated save are rejected', async () => {
  await assert.rejects(loadEconomyData(new Uint8Array(512)), /не проверены/);
  assert.throws(() => readTownSave(new Uint8Array(1024)), /не поддерживается/);
});

test('walks variable city grids and supply lists with no original assets', () => {
  const bytes = new Uint8Array(8192);
  const view = new DataView(bytes.buffer);
  const word = (at, n) => view.setUint16(at,n,true);
  const dword = (at, n) => view.setUint32(at,n,true);
  dword(0,0x85affe);
  dword(0x5c,0xaffe);
  bytes[0x60]=1;
  dword(0x66,2);
  bytes.set([14,2],0x80);
  let marker = 0x126;
  for (const [i,id] of [14,2].entries()) {
    bytes[marker] = 0x7f;
    const start = marker+1;
    bytes.set([i,id],start+0x2c0);
    bytes[start+0x6d4] = bytes[start+0x6e9] = 0x7f;
    const city = start+0x6ea;
    word(city,2);
    dword(city+17,0x100);
    const grid = city+0x44+2*8;
    dword(grid,3);
    dword(grid+4,5);
    const next = grid+0x64+15;
    const finance = next+28;
    bytes[next] = bytes[finance-1] = bytes[finance+0x88] = 0x7f;
    const tail = finance+0x89+21*16;
    word(tail+0x53,i+1);
    marker = tail+0x55+(i+1)*16;
  }
  dword(marker+4,0xf4f3f2f1);
  assert.deepEqual(readTownSave(bytes).towns.map(t=>[t.id,t.marketOpen]), [[14,true],[2,true]]);
  assert.throws(() => readTownSave(bytes.subarray(0,marker+7)), /не поддерживается/);
});

const install = process.env.P3_MARKET_FIXTURES;
test('local GOG saves from 8 and 9 April 1347', {skip: !install}, async () => {
  const data = await loadEconomyData(await readFile(join(install,'Patrician3.exe')));
  for (const [name,day,stock] of [['AUTO',8,38248],['AUTO1',9,38082]]) {
    const raw = unpackFile(await readFile(join(install,'save','Ein',name+'.pat')));
    const {date,towns,difficulty} = readTownSave(raw);
    assert.deepEqual(date,{year:1347,month:4,day});
    assert.equal(towns.length,24);
    const town = towns.find(t => t.id === 14);
    assert.equal(town.population,3502);
    assert.equal(town.stock[0],stock);
    assert.equal(quoteTrade(data, {direction:'buy',wareId:0,stock,amount:2000,thresholds:town.thresholds[0],
      difficulty,marketOpen:town.marketOpen,specialWareId:town.specialWareId}),162);
    const damaged = raw.slice();
    damaged[0x127+0x6d4] = 0;
    assert.throws(() => readTownSave(damaged), /не поддерживается/);
  }
});
