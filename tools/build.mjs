import {mkdir, readFile, writeFile, readdir, access, unlink} from 'node:fs/promises';
import {createHash} from 'node:crypto';
import {join} from 'node:path';
import {fileURLToPath} from 'node:url';
const root = fileURLToPath(new URL('../',import.meta.url));
const source = join(root,'upstream','patrician3-reimpl');
const engine = join(source,'reimpl');
const publicShell = process.argv.includes('--shell');
const out = join(root,publicShell ? 'public-shell' : 'dist');
const wasm = join(root,'.build','target','wasm32-unknown-unknown','release','p3_web.wasm');
try { await access(wasm); } catch { throw new Error('Сначала соберите движок: node tools/build-engine.mjs'); }
const hash = bytes=>createHash('sha256').update(bytes).digest('hex');
const compiled = await readFile(wasm);
const files = new Map();
for (const name of ['boot.js','index.html','install.js','launcher.js','intros.js','languages.js','russian-patch.js','russian-text.js','russian-mount.js','style.css','p3-load.js','cover.png','tabs.js'])
  files.set(name,await readFile(join(root,'web',name)));
const intros = [];
if (!publicShell) {
  for (const number of [1,2,3]) {
    const name = 'intros/Intro_'+number+'.mp4';
    for (const folder of ['web','private']) {
      try {
        files.set(name,await readFile(join(root,folder,name)));
        intros.push(name);
        break;
      } catch(e) { if(e.code!=='ENOENT') throw e; }
    }
  }
}
for (const name of ['cpr.mjs','aim.mjs','packed.mjs']) files.set('assets/'+name,await readFile(join(root,'assets',name)));
let dialogue={};
let russianResources;
if (!publicShell) {
  try { dialogue=JSON.parse(await readFile(join(root,'private','languages','rus-extra.json'),'utf8')); }
  catch(e) { if(e.code!=='ENOENT') throw e; }
  try { russianResources=await readFile(join(root,'private','languages','ru-resources.json')); }
  catch(e) { if(e.code!=='ENOENT') throw e; }
}
files.set('ru-resources.json',russianResources ?? '[]');
const labels=JSON.parse(await readFile(join(root,'web','ru-ui.json'),'utf8'));
files.set('ru-text.json',JSON.stringify({...dialogue,...labels}));
files.set('renderer/presenter.mjs',await readFile(join(root,'renderer','presenter.mjs')));
files.set('renderer/frame-mailbox.mjs',await readFile(join(root,'renderer','frame-mailbox.mjs')));
for (const name of ['ring.js','vk.js','worker.js']) files.set(name,await readFile(join(engine,'p3-web','www',name)));
const worker = files.get('worker.js').toString().replaceAll('\r\n','\n');
const dirDeclaration = "const GAME_DIR = 'game';";
const openFiles = '  await openGameFiles();';
if (!worker.includes(dirDeclaration) || !worker.includes(openFiles)) throw new Error('Изменился интерфейс OPFS upstream');
const accessLine='      const access = await syncHandle(h);';
const walkLine="  await walk(await gameDir(false), '', 0);";
if (![accessLine,walkLine,'async function openGameFiles()'].every(s=>worker.includes(s))) throw new Error('Изменился интерфейс чтения ресурсов upstream');
const frameCopy = "      const rgba = new Uint8Array(memory.buffer, ptr, w * h * 4).slice();\n      postMessage({ type: 'frame', w, h, rgba: rgba.buffer }, [rgba.buffer]);";
if (!worker.includes(frameCopy)) throw new Error('Изменился интерфейс передачи кадров upstream');
files.set('worker.js',"import {withSuffix} from './russian-mount.js';\nimport {createFrameMailbox} from './renderer/frame-mailbox.mjs';\nlet frameOutput, frameWidth, frameHeight;\n"+worker
  .replace(frameCopy,`      if (w !== frameWidth || h !== frameHeight) {
        frameOutput = createFrameMailbox(w, h);
        frameWidth = w;
        frameHeight = h;
        postMessage({type: 'frame', w, h, buffer: frameOutput.buffer});
      }
      frameOutput.write(new Uint8Array(memory.buffer, ptr, w * h * 4));`)
  .replace('async function openGameFiles()', 'async function openGameFiles(russian)')
  .replace(accessLine,`      const rel = (prefix + name).toLowerCase();
      if (russian && ['idioma/rus.pack','rus.pack'].includes(rel)) continue;
      const file = await syncHandle(h);
      const access = russian && rel === 'p2arch0_rus.cpr' ? withSuffix(file, russian.tail) : file;`)
  .replace(walkLine,walkLine+`
  if (russian) {
    const mount = (name, bytes) => {
      const file = withSuffix(null, bytes);
      const id = handles.push(file) - 1;
      const [pp,pl] = put(name);
      exports.p3_fs_add(id,pp,pl,file.getSize());
      exports.p3_free(pp,pl);
    };
    if (russian.standalone) mount('p2arch0_rus.cpr',russian.tail);
    mount('rus.pack',russian.pack);
  }`)
  .replace(dirDeclaration,"const GAME_DIR = new URL(self.location.href).searchParams.get('library') || 'game';")
  .replace(openFiles,'  await openGameFiles(opts.russian);' + `
  if (opts.language && !saves.preload('save/idioma.txt', new TextEncoder().encode(opts.language), Math.floor(Date.now()/1000), false))
    throw new Error('Не удалось передать выбранный язык движку.');`));
for (const name of ['p3-saves-main.js','p3-saves-worker.js']) files.set(name,await readFile(join(engine,'p3-web-save','js',name)));
for (const name of ['p3-audio-web.js','p3-audio-worklet.js']) files.set(name,await readFile(join(engine,'p3-audio','web',name)));
files.set('build.json',JSON.stringify({embedded:!publicShell,intros,bundledRussianResources:!!russianResources,size:compiled.length,sha256:hash(compiled),revision:'21aecded407754423316ea0a4b94d34d9ed0e20c'}));
const notice = await readFile(join(source,'LICENSE'),'utf8');
const mpl = await readFile(join(engine,'p3-audio','licenses','Symphonia-MPL-2.0.txt'),'utf8');
const attributions = await readFile(join(root,'docs','third-party.txt'),'utf8');
const dependencyNotices = await readFile(join(root,'docs','rust-dependency-notices.txt'),'utf8');
files.set('notices.txt',[attributions,notice,mpl,dependencyNotices].join('\n\n'));
files.set('rust-library-notices.html',await readFile(join(root,'docs','rust-library-notices.html')));
if (!publicShell) files.set('p3_web.wasm',compiled);
const sw = await readFile(join(root,'web','sw.js'),'utf8');
const id = hash(sw+[...files].map(([n,b])=>n+hash(b)).join(''));
files.set('sw.js',sw.replace('__BUILD_ID__',id).replace('__PRECACHE__',JSON.stringify([...files.keys()].filter(name=>!intros.includes(name)))).replace('__INTROS__',JSON.stringify(intros)));
if (intros.length) await mkdir(join(out,'intros'),{recursive:true});
await mkdir(join(out,'assets'),{recursive:true});
await mkdir(join(out,'renderer'),{recursive:true});
// Refuse to distribute unrelated or private files left in the destination.
for (const entry of await readdir(out,{recursive:true,withFileTypes:true})) {
  if (entry.isFile()) {
    const name = join(entry.parentPath,entry.name).slice(out.length+1).replaceAll('\\','/');
    if (!files.has(name)) {
      if (/^intros\/Intro_[123]\.mp4$/.test(name)) await unlink(join(out,name));
      else throw new Error('Посторонний файл в каталоге сборки: '+name);
    }
  }
}
for (const [name,bytes] of files) await writeFile(join(out,name),bytes);
console.log(out+' · '+files.size+' файлов · '+(publicShell?'оболочка для статического хостинга':'локальная сборка с движком'));
