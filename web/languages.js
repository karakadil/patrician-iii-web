import {readCprIndex} from './assets/cpr.mjs';
import {russianWindows} from './russian-patch.js';

export const russianPatch = 'p2arch0_eng.cpr.delta';
const archiveName = /^p2arch0_([a-z0-9]{1,8})\.cpr$/;
const names = {eng:'English', rus:'Русский', spa:'Español', ger:'Deutsch', deu:'Deutsch',
  fre:'Français', fra:'Français', ita:'Italiano', pol:'Polski', nld:'Nederlands', dut:'Nederlands'};
export const languageName = code => Object.hasOwn(names, code) ? names[code] : code.toUpperCase();

export function availableLanguages(files) {
  const codes = new Set();
  for (const name of files) {
    const match = archiveName.exec(name.toLowerCase());
    if (match) codes.add(match[1]);
    if (name.toLowerCase() === russianPatch) codes.add('rus');
  }
  if (codes.has('eng')) codes.add('rus');
  return [...codes].sort();
}

export async function addLanguage(dir, file) {
  const name = file.name.toLowerCase();
  if (name === 'rus.pack') {
    const installed = availableLanguages(await Array.fromAsync(dir.keys()));
    if (!installed.includes('rus')) throw new Error('Сначала выберите папку игры.');
    const text = await file.text();
    if (!/^S [a-f\d]+ (?:[a-f\d]{2})+\s*$/im.test(text)) throw new Error('В русскоязычном пакете нет строк игры.');
    const folder = await dir.getDirectoryHandle('idioma', {create:true});
    const handle = await folder.getFileHandle(name, {create:true});
    await file.stream().pipeTo(await handle.createWritable());
    return 'rus';
  }
  const code = archiveName.exec(name)?.[1];
  if (name === russianPatch) {
    await prepareRussian(dir, file);
    return 'rus';
  }
  if (!code || code === 'eng') throw new Error('Выберите архив перевода, русский патч или пакет текстов rus.pack.');
  await readCprIndex(file);
  const temp = await dir.getFileHandle('language-import.tmp', {create:true});
  try {
    await file.stream().pipeTo(await temp.createWritable());
    await temp.move(name);
  } finally {
    await dir.removeEntry('language-import.tmp').catch(()=>{});
  }
  return code;
}

export async function prepareRussian(dir, patch) {
  const base = await (await dir.getFileHandle('p2arch0_eng.cpr')).getFile();
  const name = 'p2arch0_rus.cpr';
  // Write to a temporary OPFS file so failed or interrupted decoding never
  // exposes an incomplete archive to the game or replaces an installed one.
  const temp = await dir.getFileHandle('russian-patch.tmp', {create:true});
  try {
    const writer = await temp.createWritable();
    try {
      for await (const bytes of russianWindows(base, patch)) await writer.write(bytes);
      await writer.close();
    } catch (err) {
      await writer.abort().catch(()=>{});
      throw err;
    }
    await readCprIndex(await temp.getFile());
    await temp.move(name);
  } finally {
    await dir.removeEntry('russian-patch.tmp').catch(()=>{});
  }
}
