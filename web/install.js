import {readCprIndex} from './assets/cpr.mjs';
import {russianPatch} from './languages.js';

const expected = 'fe436dc5f8addc4d3aa437eb48a8bc6415d9ba5577c1027d06db9bb915eddece';
export const libraryKey = 'p3-installed-library-v1';

async function put(dir, path, file) {
  const parts = path.split('/');
  const name = parts.pop();
  for (const part of parts) dir = await dir.getDirectoryHandle(part,{create:true});
  const handle = await dir.getFileHandle(name,{create:true});
  await file.stream().pipeTo(await handle.createWritable());
}

export async function install(files, report) {
  const list = new Map();
  for (const file of files) {
    const parts = (file.webkitRelativePath || file.name).split('/');
    const rel = (parts.length > 1 ? parts.slice(1) : parts).join('/').toLowerCase();
    list.set(rel,file);
  }
  let exe;
  for (const path of ['patrician3.exe','patrician3.exe.bak']) {
    const candidate = list.get(path);
    if (!candidate || candidate.size !== 2961408) continue;
    const digest = new Uint8Array(await crypto.subtle.digest('SHA-256',await candidate.arrayBuffer()));
    if (Array.from(digest,b=>b.toString(16).padStart(2,'0')).join('') === expected) {
      exe = candidate;
      break;
    }
  }
  if (!exe) throw new Error('Нужен английский Patrician III 1.1 GOG. Проверены Patrician3.exe и его .bak.');
  const archive = list.get('p2arch0_eng.cpr');
  if (!archive) throw new Error('В выбранной папке отсутствует p2arch0_eng.cpr');
  report('Проверка каталога ресурсов…');
  await readCprIndex(archive);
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
      report('Импорт ' + Math.floor(done/total*100) + '% · ' + file.name);
      await put(stage,path,file);
      done += file.size;
    }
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
