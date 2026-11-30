import {mkdir, readFile, writeFile, readdir, unlink} from 'node:fs/promises';
import {createHash} from 'node:crypto';
import {join} from 'node:path';
import {fileURLToPath} from 'node:url';
import {renderSitePage} from './site-pages.mjs';
const root = fileURLToPath(new URL('../',import.meta.url));
const source = join(root,'upstream','patrician3-reimpl');
const engine = join(source,'reimpl');
const publicShell = process.argv.includes('--shell');
const portable = process.argv.includes('--portable');
if (publicShell && portable) throw new Error('Укажите только один режим сборки.');
const localAssets = !publicShell && !portable;
const out = join(root,publicShell ? 'public-shell' : portable ? '.build/portable-web/dist' : 'dist');
const hash = bytes=>createHash('sha256').update(bytes).digest('hex');
const engineManifestOption = process.argv.indexOf('--engine-manifest');
let compiled, engineBuild;
if (engineManifestOption !== -1) {
  const path = process.argv[engineManifestOption+1];
  if (!publicShell || !path || path.startsWith('--')) throw new Error('Используйте --shell --engine-manifest ФАЙЛ');
  const {size, sha256, engineUrl, gameArchive} = JSON.parse(await readFile(path,'utf8'));
  if (!Number.isSafeInteger(size) || size < 8 || typeof sha256 !== 'string' || !/^[a-f0-9]{64}$/i.test(sha256) ||
      typeof engineUrl !== 'string' || !engineUrl.trim()) throw new Error('Манифесту движка нужны size, sha256 и engineUrl.');
  const url = new URL(engineUrl,'https://example.invalid/');
  if (url.protocol !== 'https:' || url.username || url.password || url.hash) throw new Error('Укажите относительный путь или HTTPS-адрес движка.');
  engineBuild = {size, sha256:sha256.toLowerCase(), engineUrl};
  if (gameArchive) {
    if (!Number.isSafeInteger(gameArchive.size) || gameArchive.size <= 0 || typeof gameArchive.sha256 !== 'string' ||
        !/^[a-f0-9]{64}$/.test(gameArchive.sha256) || gameArchive.url !== `/downloads/patrician-iii-game.${gameArchive.sha256}.zip`)
      throw new Error('Некорректный манифест архива игры.');
    engineBuild.gameArchive = gameArchive;
  }
} else {
  const wasm = join(root,'.build','target','wasm32-unknown-unknown','release','p3_web.wasm');
  compiled = await readFile(wasm).catch(error => {
    if (error.code === 'ENOENT') throw new Error('Сначала соберите движок: node tools/build-engine.mjs');
    throw error;
  });
  engineBuild = {size:compiled.length, sha256:hash(compiled)};
}
const files = new Map();
for (const name of ['boot.js','install.js','launcher.js','intros.js','languages.js','russian-patch.js','russian-text.js','russian-mount.js','style.css','p3-load.js','cover.png','cover.webp','cover-1280.webp','favicon.png','tabs.js','site-language.js','zip.js','opfs-write.js','opfs-write-worker.js','robots.txt','sitemap.xml','llms.txt'])
  files.set(name,await readFile(join(root,'web',name)));
const template = await readFile(join(root,'web','index.html'),'utf8');
files.set('index.html',renderSitePage(template,'ru'));
files.set('eng/index.html',renderSitePage(template,'en'));
const intros = [];
if (localAssets) {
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
let localDialogue={};
let russianResources;
if (localAssets) {
  try { localDialogue=JSON.parse(await readFile(join(root,'private','languages','rus-extra.json'),'utf8')); }
  catch(e) { if(e.code!=='ENOENT') throw e; }
  try { russianResources=await readFile(join(root,'private','languages','ru-resources.json')); }
  catch(e) { if(e.code!=='ENOENT') throw e; }
}
files.set('ru-resources.json',russianResources ?? '[]');
const dialogue=JSON.parse(await readFile(join(root,'web','ru-dialogue.json'),'utf8'));
const labels=JSON.parse(await readFile(join(root,'web','ru-ui.json'),'utf8'));
files.set('ru-text.json',JSON.stringify({...localDialogue,...dialogue,...labels}));
files.set('ru-tooltips.json',await readFile(join(root,'web','ru-tooltips.json')));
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
const upstreamLoader = /async function loadModule\(wasmUrl\) \{\n[\s\S]*?\n\}\n/;
if (!upstreamLoader.test(worker) || !['prepare(wasmUrl)', 'await loadModule(wasmUrl)', 'prepare(m.wasmUrl)'].every(s=>worker.includes(s)))
  throw new Error('Изменился интерфейс загрузки движка upstream');
files.set('worker.js',"import {withSuffix} from './russian-mount.js';\nimport {createFrameMailbox} from './renderer/frame-mailbox.mjs';\nimport {loadP3Module} from './p3-load.js';\nlet frameOutput, frameWidth, frameHeight;\n"+worker
  .replace(upstreamLoader,'')
  .replace('prepare(wasmUrl)', 'prepare(engineBytes)')
  .replace('await loadModule(wasmUrl)', 'await loadP3Module(engineBytes)')
  .replace('prepare(m.wasmUrl)', 'prepare(m.engineBytes)')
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
const saveDir = join(engine,'p3-web-save','js');
const savesMain = (await readFile(join(saveDir,'p3-saves-main.js'),'utf8')).replaceAll('\r\n','\n');
const saveWriter = /      \/\/ `createWritable`[^\n]*\n      const w = await f\.h\.createWritable\(\);\n      try \{ await w\.write\(bytes\); \} finally \{ await w\.close\(\); \}/;
if (!saveWriter.test(savesMain)) throw new Error('Изменился интерфейс записи сохранений upstream');
files.set('p3-saves-main.js',"import {writeOpfs} from './opfs-write.js';\n"+savesMain.replace(
  saveWriter,'      await writeOpfs(f.h,new Blob([bytes]).stream(),true);'));
files.set('p3-saves-worker.js',await readFile(join(saveDir,'p3-saves-worker.js')));
for (const name of ['p3-audio-web.js','p3-audio-worklet.js']) files.set(name,await readFile(join(engine,'p3-audio','web',name)));
files.set('build.json',JSON.stringify({embedded:!publicShell,intros,bundledRussianResources:!!russianResources,...engineBuild,revision:'21aecded407754423316ea0a4b94d34d9ed0e20c'}));
const notice = await readFile(join(source,'LICENSE'),'utf8');
const mpl = await readFile(join(engine,'p3-audio','licenses','Symphonia-MPL-2.0.txt'),'utf8');
const attributions = await readFile(join(root,'docs','third-party.txt'),'utf8');
const dependencyNotices = await readFile(join(root,'docs','rust-dependency-notices.txt'),'utf8');
files.set('notices.txt',[attributions,notice,mpl,dependencyNotices].join('\n\n'));
files.set('rust-library-notices.html',await readFile(join(root,'docs','rust-library-notices.html')));
if (!publicShell) files.set('p3_web.wasm',compiled);
const sw = await readFile(join(root,'web','sw.js'),'utf8');
const id = hash(sw+[...files].map(([n,b])=>n+hash(b)).join(''));
const precache = [...files.keys()]
  .filter(name => !['p3_web.wasm','cover.png','cover.webp'].includes(name) && !intros.includes(name))
  .map(name => name === 'eng/index.html' ? 'eng' : name);
files.set('sw.js',sw.replace('__BUILD_ID__',id).replace('__PRECACHE__',JSON.stringify(precache)).replace('__INTROS__',JSON.stringify(intros)));
if (intros.length) await mkdir(join(out,'intros'),{recursive:true});
await mkdir(join(out,'assets'),{recursive:true});
await mkdir(join(out,'renderer'),{recursive:true});
await mkdir(join(out,'eng'),{recursive:true});
// Refuse to distribute unrelated or private files left in the destination.
for (const entry of await readdir(out,{recursive:true,withFileTypes:true})) {
  if (entry.isFile()) {
    const name = join(entry.parentPath,entry.name).slice(out.length+1).replaceAll('\\','/');
    if (!files.has(name)) {
      if (name === 'logo.png' || /^intros\/Intro_[123]\.mp4$/.test(name)) await unlink(join(out,name));
      else throw new Error('Посторонний файл в каталоге сборки: '+name);
    }
  }
}
for (const [name,bytes] of files) await writeFile(join(out,name),bytes);
console.log(out+' · '+files.size+' файлов · '+(publicShell?'оболочка для статического хостинга':'локальная сборка с движком'));
