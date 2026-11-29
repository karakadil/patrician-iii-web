import {newRing, push, tickFrame} from './ring.js';
import {vkOf} from './vk.js';
import {SaveStore} from './p3-saves-main.js';
import {createAudioContext, attachRing, keepAudioAlive} from './p3-audio-web.js';
import {install, libraryKey} from './install.js';
import {addLanguage, availableLanguages, languageName, prepareRussian, russianPatch} from './languages.js';
import {playIntros} from './intros.js';
import {createPresenter} from './renderer/presenter.mjs';

const el = id => document.getElementById(id);
const say = text => { el('message').textContent = text; };

export async function startLauncher() {
  const build = await (await fetch('./build.json')).json();
  const opfs = await navigator.storage.getDirectory();
  const store = new SaveStore({root:opfs});
  const choicePath = 'save/idioma.txt';
  const saved = await store.read(choicePath);
  let language = saved ? new TextDecoder().decode(saved).trim().toLowerCase() : 'eng';
  let ready = false, haveGame = false, busy = false, running = false, awaitingEngine = false, audio;
  el('language').value = language === 'rus' ? 'rus' : 'eng';
  el('language').onchange = async event => {
    const code = event.target.value;
    busy = true; controls();
    try {
      await store.write(choicePath, new TextEncoder().encode(code));
      language = code;
    } catch(e) { event.target.value = language; say(e.message); }
    finally { busy = false; controls(); }
  };
  el('language').disabled = false;
  if (!build.embedded) {
    const {checkPrivateEngine} = await import('./p3-load.js');
    let available = false;
    try { available = await checkPrivateEngine(); } catch { /* first launch */ }
    if (!available) {
      awaitingEngine = true;
      el('module').hidden = false;
      say('Выберите p3_web.wasm из вашей локальной сборки.');
      el('pick').disabled = true;
      el('wasm').onchange = async event => {
        try {
          const file = event.target.files[0];
          if (!file) return;
          const {storePrivateEngine} = await import('./p3-load.js');
          await storePrivateEngine(file);
          location.reload();
        } catch(e) { say(e.message); }
      };
      return;
    }
  }
  const ring = newRing();
  const library = localStorage.getItem(libraryKey);
  const url = new URL('./worker.js',import.meta.url);
  if (library) url.searchParams.set('library',library);
  const worker = new Worker(url,{type:'module'});
  store.attach(worker);
  store.onerror = e => say('Ошибка записи сохранения · '+e.message);
  let files = new Set();
  const gameDir = () => opfs.getDirectoryHandle(library || 'game');
  function showLanguages() {
    const codes = haveGame ? availableLanguages(files) : ['eng','rus'];
    if (!codes.includes(language)) language = 'eng';
    const options = codes.map(code=>new Option(languageName(code), code));
    el('language').replaceChildren(...options);
    el('language').value = language;
  }
  const canvas = el('screen');
  const enqueueFrame = createPresenter(canvas,()=>tickFrame(ring));
  function controls() {
    el('play').disabled = !(ready && haveGame) || busy || running;
    el('pick').disabled = awaitingEngine || busy || running;
    el('language').disabled = busy || running;
    el('addlanguage').disabled = !haveGame || !ready || busy || running;
    el('import').disabled = !ready || busy || running;
  }
  function fail(reason) {
    busy = false;
    say(reason);
    if (running) {
      el('stage').hidden = true; el('launcher').hidden = false;
      // The game loop cannot be restarted inside the same worker.
      running = false; ready = false;
    }
    controls();
  }
  async function showSaves() {
    const ul = el('saves');
    const rows = await store.list();
    ul.replaceChildren();
    if (!rows.length) { ul.textContent = 'Сохранений пока нет.'; return; }
    for (const row of rows) {
      const li = document.createElement('li'), btn = document.createElement('button');
      li.append(row.name); btn.textContent = 'Скачать';
      btn.onclick = () => store.download(row.rel).catch(e=>say(e.message));
      li.append(btn); ul.append(li);
    }
  }
  worker.onerror = event => fail(event.message || 'Сбой игрового потока. Обновите страницу.');
  worker.onmessage = async ({data:m}) => {
    if (m.type === 'frame') { enqueueFrame(m); return; }
    if (m.type === 'ready') { ready = true; say(''); }
    if (m.type === 'files') {
      const names = Object.keys(m.files).map(n=>n.toLowerCase());
      haveGame = names.includes('patrician3.exe') && names.includes('p2arch0_eng.cpr');
      files = new Set(names);
      showLanguages();
      if (haveGame) el('files').textContent = 'Базовая версия · Patrician III GOG 1.1 (English)';
    }
    if (m.type === 'running') {
      running = true; busy = false; say(''); el('stage').hidden = false;
      el('launcher').hidden = true; canvas.focus();
    }
    if (m.type === 'audio' && audio) {
      try { await attachRing(audio,{buffer:m.buffer},0,new URL('./p3-audio-worklet.js',import.meta.url)); keepAudioAlive(audio); }
      catch(e) { console.error('Web Audio',e); }
    }
    if (m.type === 'log' && m.level) console.warn(m.text);
    if (m.type === 'error') fail(m.text);
    if (m.type === 'finished') {
      await store.flush();
      if (m.code === 0) location.reload(); else fail('Движок завершился с кодом ' + m.code + '. Обновите страницу для перезапуска.');
    }
    controls();
  };
  worker.postMessage({type:'init',ring,wasmUrl:new URL('p3_web.wasm',location.href).href});
  await store.sendInitialSaves();
  await showSaves();
  el('addlanguage').onclick = () => {
    say('Выберите архив p2arch0_КОД.cpr, патч p2arch0_eng.cpr.delta или пакет текстов rus.pack.');
    el('languagefile').click();
  };
  el('languagefile').onchange = async event => {
    const file = event.target.files[0];
    if (!file || busy || running) return;
    busy = true; controls(); say('Подготовка перевода…');
    try {
      const code = await addLanguage(await gameDir(), file);
      if (!file.name.toLowerCase().endsWith('.pack')) files.add('p2arch0_' + code + '.cpr');
      await store.write(choicePath, new TextEncoder().encode(code));
      language = code;
      say('Добавлен язык · ' + languageName(code));
    } catch(e) { say(e.message); }
    finally { showLanguages(); event.target.value = ''; busy = false; controls(); }
  };
  el('pick').onclick = () => el('folder').click();
  el('folder').onchange = async event => {
    if (!event.target.files.length || busy) return;
    busy = true; controls();
    try {
      await store.persist();
      await install(event.target.files,say);
      location.reload();
    } catch(e) { fail(e.message); event.target.value = ''; }
  };
  el('import').onclick = () => el('savefiles').click();
  el('savefiles').onchange = async event => {
    busy = true; controls();
    try {
      const reasons = {exists:'уже есть в библиотеке',invalid:'формат не распознан',size:'неверный размер',extension:'неверное расширение'};
      const messages = [];
      for (const file of event.target.files) {
        const result = await store.importFile(file);
        messages.push(file.name + ' — ' + (result.ok ? 'импортирован' : reasons[result.reason] || result.reason));
      }
      await showSaves(); say(messages.join(' · '));
    } catch(e) { say(e.message); }
    finally { event.target.value = ''; busy = false; controls(); }
  };
  el('play').onclick = async () => {
    busy = true; controls(); say('Загрузка игры…');
    try { audio = await createAudioContext(); } catch { audio = null; }
    let russian;
    if (language === 'rus') {
      try {
        say('Подготовка русского перевода…');
        const dir = await gameDir();
        if (!files.has('p2arch0_rus.cpr') && files.has(russianPatch) && !build.bundledRussianResources) {
          try {
            const patch = await (await dir.getFileHandle(russianPatch)).getFile();
            await prepareRussian(dir, patch);
            files.add('p2arch0_rus.cpr');
          } catch(e) { console.warn('Используется встроенный перевод:',e.message); }
        }
        const {russianResources} = await import('./russian-text.js');
        russian = await russianResources(dir, files.has('p2arch0_rus.cpr'));
      } catch(e) { await audio?.close().catch(()=>{}); fail(e.message); return; }
    }
    try { await playIntros(build.intros); } catch(e) { console.warn('Видео',e); }
    const r = el('resolution').value;
    const [w,h] = r.split('×').map(Number);
    worker.postMessage({type:'start', language, russian, modern:r === 'saved' ? 0 : r === 'auto' ? 1 : 2,
      w:w||0,h:h||0, monitorW:Math.round(window.screen.width*devicePixelRatio),
      monitorH:Math.round(window.screen.height*devicePixelRatio), audioRate:audio?.sampleRate || 0}, russian ? [russian.tail,russian.pack.buffer] : []);
  };
  const full = () => document.fullscreenElement ? document.exitFullscreen() : el('stage').requestFullscreen?.();
  el('full').onclick = full;
  el('touch').hidden = !navigator.maxTouchPoints;
  // Directions are sent separately so edge scrolling never moves the game cursor.
  let edge = 0, hover;
  const setEdge = next => {
    if (next !== edge && push(ring, 7, next)) edge = next;
  };
  function updateEdge(e, box = canvas.getBoundingClientRect()) {
    const x = e.clientX - box.left, y = e.clientY - box.top;
    if (!running || document.hidden || e.pointerType !== 'mouse' ||
        x < 0 || y < 0 || x >= box.width || y >= box.height) {
      setEdge(0);
      return;
    }
    const width = Math.min(16, box.width / 4), height = Math.min(16, box.height / 4);
    setEdge((x < width ? 1 : 0) | (y < height ? 2 : 0) |
      (x >= box.width - width ? 4 : 0) | (y >= box.height - height ? 8 : 0));
  }
  const clearEdge = () => { hover = undefined; setEdge(0); };
  const refreshEdge = () => {
    if (hover && document.elementFromPoint(hover.clientX, hover.clientY) === canvas) updateEdge(hover);
    else clearEdge();
  };
  new ResizeObserver(refreshEdge).observe(canvas);
  window.addEventListener('resize', refreshEdge);
  document.addEventListener('fullscreenchange', refreshEdge);
  function move(e) {
    const box = canvas.getBoundingClientRect();
    const coord = (n,length) => Math.min(65535,Math.max(0,Math.floor(n/length*65536)));
    push(ring,1,coord(e.clientX-box.left,box.width),coord(e.clientY-box.top,box.height));
    hover = e;
    updateEdge(e, box);
  }
  const button = e => e.pointerType === 'touch' && el('right').checked ? 2 : e.button;
  canvas.onpointermove = move;
  canvas.onpointerenter = move;
  canvas.onpointerleave = canvas.onpointercancel = clearEdge;
  canvas.onpointerdown = e => { canvas.setPointerCapture(e.pointerId); move(e); push(ring,2,button(e),1); e.preventDefault(); };
  canvas.onpointerup = e => { move(e); push(ring,2,button(e),0); e.preventDefault(); };
  canvas.oncontextmenu = e => e.preventDefault();
  canvas.addEventListener('wheel', event => {
    const steps = -Math.sign(event.deltaY);
    if (steps) push(ring, 3, steps * 120);
    event.preventDefault();
  }, {passive:false});
  for (const type of ['keyup','keydown']) window.addEventListener(type,e=>{
    if (!running || e.metaKey) return;
    if (e.altKey && e.code === 'Enter') { if (type === 'keydown' && !e.repeat) full(); e.preventDefault(); return; }
    const vk = vkOf(e.code); if (vk) {push(ring,4,vk,Number(type === 'keydown'));e.preventDefault();}
  });
  document.addEventListener('visibilitychange', clearEdge);
  window.onblur = () => { clearEdge(); push(ring,5,0); };
  window.onfocus = () => push(ring,5,1);
  window.addEventListener('pagehide',()=>push(ring,6));
  controls();
}
