import {readCprIndex} from './assets/cpr.mjs';
import {russianWindows} from './russian-patch.js';
import {writeOpfs} from './opfs-write.js';

export const russianPatch = 'p2arch0_eng.cpr.delta';
export const russianArchive = 'p2arch0_rus.cpr';
const russianPending = 'russian-patch.pending';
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

async function findFile(dir, name) {
  return dir.getFileHandle(name).catch(error => {
    if (error.name !== 'NotFoundError') throw error;
  });
}

async function writeRussianArchive(dir, target, patch) {
  const base = await (await dir.getFileHandle('p2arch0_eng.cpr')).getFile();
  const chunks = russianWindows(base,patch);
  await writeOpfs(target,new ReadableStream({
    async pull(controller) {
      const {done,value} = await chunks.next();
      if (done) controller.close();
      else controller.enqueue(value);
    },
    cancel: () => chunks.return(),
  }));
  await readCprIndex(await target.getFile());
}

async function clearInterruptedRussian(dir) {
  if (!await findFile(dir,russianPending)) return;
  if (await findFile(dir,russianArchive)) await dir.removeEntry(russianArchive);
  await dir.removeEntry(russianPending);
}

export async function ensureRussianArchive(dir) {
  await clearInterruptedRussian(dir);
  if (await findFile(dir,russianArchive)) return;
  const patch = await (await dir.getFileHandle(russianPatch)).getFile();
  // The launcher owns the library lock. Mark incomplete writes so a restart
  // can retry without needing space for two copies of the decoded archive.
  await dir.getFileHandle(russianPending,{create:true});
  try {
    const archive = await dir.getFileHandle(russianArchive,{create:true});
    await writeRussianArchive(dir,archive,patch);
    await dir.removeEntry(russianPending);
  } catch (error) {
    await clearInterruptedRussian(dir).catch(()=>{});
    throw error;
  }
}
