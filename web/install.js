import {readCprIndex} from './assets/cpr.mjs';
import {russianPatch} from './languages.js';
import {zipEntries} from './zip.js';
import {writeOpfs} from './opfs-write.js';

const expected = 'fe436dc5f8addc4d3aa437eb48a8bc6415d9ba5577c1027d06db9bb915eddece';
export const libraryKey = 'p3-installed-library-v1';
export const downloadedMarker = '.downloaded-game';
export const folderMarker = '.selected-game-folder';
const resourceFolders = /^(musik|videos|maps|scripts|images|navdata|iso|fonts)$/;

async function sha256(bytes) {
  const hash = new Uint8Array(await crypto.subtle.digest('SHA-256',bytes));
  return Array.from(hash, byte => byte.toString(16).padStart(2,'0')).join('');
}

async function collectGamePaths(dir, paths, prefix = '') {
  for await (const [name, handle] of dir.entries()) {
    const path = name.toLowerCase().normalize('NFC');
    if (handle.kind === 'directory') {
      if (prefix || resourceFolders.test(path)) await collectGamePaths(handle,paths,prefix+path+'/');
    } else if (prefix || /^(patrician3\.exe|p2arch\d+_eng\.cpr)$/.test(path) || path === russianPatch) {
      paths.push(prefix+path);
    }
  }
}

export async function matchesLegacyDownload(dir) {
  // Before the source was recorded, the site offered a single ZIP (a6f18c2e).
  // Match its base file list and small sidecar archive, excluding added languages.
  const paths = [];
  await collectGamePaths(dir,paths);
  const index = new TextEncoder().encode(paths.sort().join('\n'));
  if (await sha256(index) !== '952c8edd3a2d742a28080c7921fa82dd6bd9399b857c507eb6c0bbb9f16f04ca') return false;
  const sidecar = await (await dir.getFileHandle('p2arch1_eng.cpr')).getFile();
  return sidecar.size === 7712 && await sha256(await sidecar.arrayBuffer()) ===
    '45acc1f0df18f14c9d78d30b74a37c254bf6f19c3b28e3bc255178e2e6a1912f';
}

async function put(dir, path, file) {
  const parts = path.split('/');
  const name = parts.pop();
  for (const part of parts) dir = await dir.getDirectoryHandle(part,{create:true});
  const handle = await dir.getFileHandle(name,{create:true});
  await writeOpfs(handle,await file.stream());
  return handle;
}

export function install(files, report) {
  const list = new Map();
  for (const file of files) {
    const parts = (file.webkitRelativePath || file.name).split('/');
    const rel = (parts.length > 1 ? parts.slice(1) : parts).join('/').toLowerCase();
    list.set(rel,file);
  }
  return installFiles(list, report);
}

async function installArchive(archive, report) {
  const entries = new Map((await zipEntries(archive)).map(file => [file.name.toLowerCase(),file]));
  const base = [...entries.keys()].find(name => {
    if (!/(^|\/)p2arch0_eng\.cpr$/.test(name)) return false;
    const prefix = name.slice(0,-'p2arch0_eng.cpr'.length);
    return entries.has(prefix+'patrician3.exe') || entries.has(prefix+'patrician3.exe.bak');
  });
  if (!base) throw new Error('В ZIP нужна папка Patrician III с p2arch0_eng.cpr и Patrician3.exe или его .bak.');
  const prefix = base.slice(0,-'p2arch0_eng.cpr'.length);
  const list = new Map([...entries].filter(([name]) => name.startsWith(prefix))
    .map(([name,file]) => [name.slice(prefix.length),file]));
  return installFiles(list, report, true);
}

export async function installDownloadedGame(artifact, report, progress) {
  const root = await navigator.storage.getDirectory();
  const name = 'pending-game-download.zip';
  const handle = await root.getFileHandle(name,{create:true});
  try {
    const response = await fetch(artifact.url,{cache:'no-store',credentials:'omit'});
    if (!response.ok || !response.body) throw new Error(`Сервер вернул HTTP ${response.status}.`);
    let bytes = 0;
    progress(0);
    const download = response.body.pipeThrough(new TransformStream({
      transform(chunk, controller) {
        bytes += chunk.byteLength;
        if (bytes > artifact.size) throw new Error('Размер архива игры превышает ожидаемый.');
        controller.enqueue(chunk);
        progress(Math.floor(100 * bytes / artifact.size));
      },
      flush() {
        if (bytes !== artifact.size) throw new Error('Загрузка архива игры оборвалась.');
      },
    }));
    await writeOpfs(handle,download);
    report('Распаковываем файлы игры…','Extracting the game files…');
    return await installArchive(await handle.getFile(),report);
  } finally {
    await root.removeEntry(name).catch(()=>{});
  }
}

async function installFiles(list, report, downloaded = false) {
  let exe;
  for (const path of ['patrician3.exe','patrician3.exe.bak']) {
    const candidate = list.get(path);
    if (!candidate || candidate.size !== 2961408) continue;
    const bytes = await new Response(await candidate.stream()).arrayBuffer();
    if (await sha256(bytes) === expected) {
      exe = candidate;
      break;
    }
  }
  if (!exe) throw new Error('Нужен английский Patrician III 1.1 GOG. Проверены Patrician3.exe и его .bak.');
  const archive = list.get('p2arch0_eng.cpr');
  if (!archive) throw new Error('В выбранной папке отсутствует p2arch0_eng.cpr');
  const selected = [...list].filter(([path]) =>
    /^p2arch\d+_[a-z0-9]+\.cpr$/.test(path) ||
    /^(musik|videos|maps|scripts|images|navdata|iso|fonts)\//.test(path) ||
    /^(?:idioma\/)?[a-z0-9]{1,8}\.pack$/.test(path) || path === russianPatch);
  selected.unshift(['Patrician3.exe',exe]);
  const key = 'p3-game-' + crypto.randomUUID();
  const root = await navigator.storage.getDirectory();
  const stage = await root.getDirectoryHandle(key,{create:true});
  const total = selected.reduce((sum,[,f])=>sum+f.size,0);
  let done = 0;
  try {
    for (const [path,file] of selected) {
      const percent = Math.floor(done/total*100);
      report(`Копируем файлы игры… ${percent}%`, `Copying game files… ${percent}%`);
      const handle = await put(stage,path,file);
      if (path === 'p2arch0_eng.cpr') {
        report('Проверяем архив ресурсов…', 'Checking the game archive…');
        await readCprIndex(await handle.getFile());
      }
      done += file.size;
    }
    // Keep the source with its library. An empty directory adds no game file.
    await stage.getDirectoryHandle(downloaded ? downloadedMarker : folderMarker,{create:true});
    const old = localStorage.getItem(libraryKey);
    localStorage.setItem(libraryKey,key);
    if (old && /^p3-game-[0-9a-f-]{36}$/.test(old))
      await root.removeEntry(old,{recursive:true}).catch(()=>{});
    return exe.name;
  } catch (err) {
    await root.removeEntry(key,{recursive:true}).catch(()=>{});
    throw err;
  }
}
