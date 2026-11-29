// Prepare only the localized entries for a personal build from the owner's
// English and Russian archives. The game engine supplies the rest from OPFS.
import {openAsBlob} from 'node:fs';
import {mkdir, writeFile} from 'node:fs/promises';
import {readCprIndex} from '../assets/cpr.mjs';

const [basePath, russianPath] = process.argv.slice(2);
if (!basePath || !russianPath) throw new Error('Нужны пути к английскому и русскому CPR.');
const [eng, rus] = await Promise.all([openAsBlob(basePath), openAsBlob(russianPath)]);
const [baseIndex, russianIndex] = await Promise.all([readCprIndex(eng), readCprIndex(rus)]);
const base = new Map(baseIndex.map(e => [e.path.toLowerCase(), e]));
const translated = [];
for (const entry of russianIndex) {
  if (entry.flags !== 1) continue;
  const original = base.get(entry.path.toLowerCase().replaceAll('_rus.', '_eng.'));
  const bytes = Buffer.from(await rus.slice(entry.offset,entry.offset+entry.size).arrayBuffer());
  if (original?.size === entry.size) {
    const old = await eng.slice(original.offset,original.offset+original.size).arrayBuffer();
    if (bytes.equals(Buffer.from(old))) continue;
  }
  translated.push([entry.path, bytes.toString('base64')]);
}
const dir = new URL('../private/languages/', import.meta.url);
await mkdir(dir,{recursive:true});
await writeFile(new URL('ru-resources.json',dir), JSON.stringify(translated));
console.log('Ресурсов русского перевода для локальной сборки: ' + translated.length);
