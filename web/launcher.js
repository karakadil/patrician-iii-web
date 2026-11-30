import {newRing, push, tickFrame} from './ring.js';
import {vkOf} from './vk.js';
import {SaveStore} from './p3-saves-main.js';
import {createAudioContext, attachRing, keepAudioAlive} from './p3-audio-web.js';
import {downloadedMarker, folderMarker, install, installDownloadedGame, libraryKey, matchesLegacyDownload} from './install.js';
import {availableLanguages, ensureRussianArchive, languageName, russianArchive, russianPatch} from './languages.js';
import {playIntros} from './intros.js';
import {createPresenter} from './renderer/presenter.mjs';
import {checkPrivateEngine, downloadPrivateEngine, storePrivateEngine} from './p3-load.js';
import {setSiteLabel, setSiteText} from './site-language.js';

const el = id => document.getElementById(id);
const say = (ru, en) => setSiteText(el('message'), ru, en);
function deferred() {
  let resolve, reject;
  const promise = new Promise((success, failure) => { resolve = success; reject = failure; });
  return {promise,resolve,reject};
}

async function playableSaveName(name) {
  const match = /^(.*)(\.(?:pat|pst))$/i.exec(name);
  if (!match) return name;
  const [,stem,extension] = match;
  const encoder = new TextEncoder();
  // The original load menu ignores names longer than 12 bytes before the dot.
  if (encoder.encode(stem).length <= 12) return name;
  const digest = new Uint8Array(await crypto.subtle.digest('SHA-256',encoder.encode(stem.toLowerCase())));
  const suffix = Array.from(digest.subarray(0,5), byte => byte.toString(16).padStart(2,'0')).join('');
  const first = stem.match(/[a-z0-9]/i)?.[0].toUpperCase() ?? 'S';
  return first+'-'+suffix+extension.toLowerCase();
}

async function playableSave(file) {
  const name = await playableSaveName(file.name.replace(/[\\/:*?"<>|]/g, '_'));
  return name === file.name ? file : new File([file],name);
}

export async function startLauncher() {
  const build = await (await fetch('./build.json')).json();
  const opfs = await navigator.storage.getDirectory();
  const store = new SaveStore({root:opfs});
  const pendingSaves = new SaveStore({root:opfs,saveDir:'pending-saves'});
  const choicePath = 'save/idioma.txt';
  const saved = await store.read(choicePath);
  let language = saved ? new TextDecoder().decode(saved).trim().toLowerCase() : 'eng';
  let haveGame = false, busy = false, running = false, audio, worker;
  let library = localStorage.getItem(libraryKey);
  let files = new Set();
  const gameDir = () => opfs.getDirectoryHandle(library || 'game');
  let ring = newRing();
  const canvas = el('screen');
  const normalizedPoint = (point,length) => Math.min(65535,Math.max(0,Math.floor(point/length*65536)));
  const touchRight = el('touch-right');
  let touchPress;
  const rightClickEnabled = () => touchRight.getAttribute('aria-pressed') === 'true';
  const toggleRightClick = enabled => touchRight.setAttribute('aria-pressed',String(enabled));
  touchRight.onclick = () => toggleRightClick(!rightClickEnabled());
  const enqueueFrame = createPresenter(canvas,()=>tickFrame(ring));
  const progress = el('progress-bar');
  const folderStatus = (ru, en) => setSiteText(el('files'), ru, en);
  const saveStatus = (ru, en) => setSiteText(el('save-status'), ru, en);
  const pick = el('pick');
  const [folderIcon, replaceIcon] = pick.querySelectorAll('svg');
  const bundleLink = el('bundle-link');
  const bundleProgress = el('bundle-progress');
  const bundleStatus = (ru,en) => setSiteText(el('bundle-status'),ru,en);

  function showProgress(ru, en, percent) {
    setSiteText(el('progress-label'), ru, en);
    if (percent === undefined) progress.removeAttribute('value');
    else if (progress.value !== percent || !progress.hasAttribute('value')) progress.value = percent;
    const label = percent === undefined ? '' : percent + '%';
    if (el('progress-percent').textContent !== label) el('progress-percent').textContent = label;
    el('engine-progress').hidden = false;
  }

  async function gameEngine() {
    showProgress('Проверяем сохранённый движок…', 'Checking for a saved engine…');
    const cached = await checkPrivateEngine(build);
    if (cached?.current) return cached.file;
    if (!build.engineUrl && !build.embedded) {
      el('module').hidden = false;
      say('Выберите p3_web.wasm из локальной сборки.', 'Choose p3_web.wasm from your local build.');
      return;
    }
    const [ru,en] = cached?.file.size
      ? ['Вышло обновление, подождите немного…', 'An update is available. Please wait a moment…']
      : ['Скачиваем движок…', 'Downloading the engine…'];
    showProgress(ru,en,0);
    el('engine-progress').scrollIntoView({block:'nearest'});
    try {
      return await downloadPrivateEngine(build, (loaded,total) => {
        if (loaded === total) showProgress('Проверяем и сохраняем движок…', 'Verifying and saving the engine…', 100);
        else showProgress(ru,en,Math.floor(100 * loaded / total));
      });
    } catch (error) {
      el('module').hidden = false;
      console.warn('Engine download failed:', error);
      say('Не удалось скачать движок. Проверьте соединение и нажмите «Играть» ещё раз.',
        'The engine could not be downloaded. Check your connection and select Play again.');
    }
  }

  el('language').onchange = async event => {
    const code = event.target.value;
    busy = true; controls();
    try {
      await store.write(choicePath, new TextEncoder().encode(code));
      language = code;
    } catch(e) { event.target.value = language; say(e.message, 'Could not save the game language.'); }
    finally { busy = false; controls(); }
  };
  store.onerror = e => say('Ошибка записи сохранения · '+e.message, 'Could not save the game · '+e.message);
  function showLanguages() {
    const codes = haveGame ? availableLanguages(files) : ['eng','rus'];
    if (!codes.includes(language)) language = 'eng';
    const options = codes.map(code=>new Option(languageName(code), code));
    el('language').replaceChildren(...options);
    el('language').value = language;
  }
  async function refreshLibrary() {
    let dir, source;
    try {
      dir = await gameDir();
      const names = [];
      for await (const [name, handle] of dir.entries()) {
        if (handle.kind === 'file') names.push(name.toLowerCase());
        else if (name === downloadedMarker || name === folderMarker) source = name;
      }
      files = new Set(names);
    } catch (error) {
      if (error.name !== 'NotFoundError') throw error;
      files.clear();
    }
    haveGame = files.has('patrician3.exe') && files.has('p2arch0_eng.cpr');
    if (haveGame && !source && library && build.gameArchive) {
      try {
        source = await matchesLegacyDownload(dir) ? downloadedMarker : folderMarker;
        await dir.getDirectoryHandle(source,{create:true});
      } catch (error) {
        console.warn('Could not restore the installation source:', error);
      }
    }
    const downloaded = source === downloadedMarker;
    el('folder-ready').hidden = !haveGame || downloaded;
    el('bundle-ready').hidden = !haveGame || !downloaded;
    folderIcon.toggleAttribute('hidden',haveGame);
    replaceIcon.toggleAttribute('hidden',!haveGame);
    if (haveGame) setSiteLabel(pick, 'Сменить папку игры', 'Change game folder');
    else setSiteLabel(pick, 'Выбрать папку игры', 'Choose game folder');
    folderStatus('');
    bundleStatus('');
    showLanguages();
  }

  function controls() {
    el('play').disabled = !haveGame || busy || running;
    pick.disabled = busy || running;
    bundleLink.setAttribute('aria-disabled', String(busy || running));
    el('language').disabled = busy || running;
    el('resolution').disabled = busy || running;
    el('import').disabled = busy || running;
    el('wasm').disabled = busy || running;
  }

  if (build.gameArchive) {
    bundleLink.href = build.gameArchive.url;
    el('bundle-option').hidden = false;
    bundleLink.onclick = async event => {
      event.preventDefault();
      if (busy || running) return;
      bundleStatus('Подключаемся к серверу…','Connecting to the download server…');
      bundleProgress.removeAttribute('value');
      bundleProgress.hidden = false;
      await connectGame(() => installDownloadedGame(build.gameArchive, (ru,en) => {
        bundleProgress.removeAttribute('value');
        bundleStatus(ru,en);
      }, percent => {
        if (bundleProgress.hasAttribute('value') && bundleProgress.value === percent) return;
        bundleProgress.value = percent;
        bundleStatus(`Скачиваем файлы игры… ${percent}%`,`Downloading game files… ${percent}%`);
      }), bundleStatus);
      bundleProgress.hidden = true;
    };
  }

  function closeGame() {
    worker?.terminate();
    worker = undefined;
    store.port = null;
    store.pending.clear();
    audio?.close().catch(()=>{});
    audio = undefined;
    running = false;
    touchPress = undefined;
    toggleRightClick(false);
    el('stage').removeAttribute('data-fit-viewport');
    el('full').setAttribute('aria-pressed','false');
    el('stage').hidden = true;
    el('launcher').hidden = false;
  }

  async function showSaves() {
    const ul = el('saves');
    const rows = await store.list();
    const queued = await pendingSaves.list();
    ul.replaceChildren();
    if (!rows.length && !queued.length) {
      const li = document.createElement('li');
      setSiteText(li, 'Сохранений пока нет.', 'No saved games yet.');
      ul.append(li);
    }
    for (const row of rows) {
      const li = document.createElement('li'), btn = document.createElement('button');
      li.append(row.name);
      setSiteText(btn, 'Скачать', 'Download');
      btn.onclick = () => store.download(row.rel).catch(e=>saveStatus(e.message));
      li.append(btn); ul.append(li);
    }
    for (const row of queued) {
      const li = document.createElement('li'), note = document.createElement('span');
      setSiteText(note, 'Ожидает проверки', 'Waiting for verification');
      li.append(row.name,note);
      ul.append(li);
    }
  }

  async function validateQueuedSaves() {
    const rejected = [];
    for (const row of await pendingSaves.list()) {
      const file = await (await pendingSaves.fileHandle(row.rel, false)).h.getFile();
      const result = await store.importFile(await playableSave(file));
      if (!result.ok && result.reason !== 'exists') rejected.push(row.name);
      await pendingSaves.remove(row.rel);
    }
    await showSaves();
    saveStatus('');
    return rejected;
  }

  async function migrateSaveNames() {
    const groups = new Map();
    for (const row of await store.list()) {
      const name = await playableSaveName(row.name);
      if (name === row.name) continue;
      const stem = row.name.slice(0,-4).toLowerCase();
      if (!groups.has(stem)) groups.set(stem,[]);
      groups.get(stem).push({row,rel:`${store.saveDir}/${name}`});
    }
    for (const group of groups.values()) {
      const files = await Promise.all(group.map(async ({row,rel}) => ({
        from:row.rel, rel, source:await store.read(row.rel), existing:await store.read(rel)
      })));
      // Preserve originals if a different save already uses the short name.
      if (files.some(({source,existing}) => !source || existing &&
          (existing.length !== source.length || !existing.every((byte,i)=>byte===source[i])))) continue;
      for (const file of files) if (!file.existing) await store.write(file.rel,file.source);
      for (const file of files) await store.remove(file.from);
    }
  }

  async function startGame(engineFile, russian) {
    const engineBytes = await engineFile.arrayBuffer();
    const url = new URL('./worker.js',import.meta.url);
    if (library) url.searchParams.set('library',library);
    const gameWorker = worker = new Worker(url,{type:'module'});
    ring = newRing();
    store.attach(gameWorker);
    const initialized = deferred(), launched = deferred(), failure = deferred();
    function workerError(ru, en = ru) {
      if (!running) {
        failure.reject(Object.assign(new Error(ru), {english:en}));
        return;
      }
      closeGame();
      say(ru, en);
      controls();
    }
    gameWorker.onerror = event => workerError(event.message || 'Сбой игрового потока.', event.message || 'Game worker failed.');
    gameWorker.onmessage = async ({data:m}) => {
      if (m.type === 'frame') enqueueFrame(m);
      if (m.type === 'ready') initialized.resolve();
      if (m.type === 'running') {
        running = true;
        el('stage').hidden = false;
        el('launcher').hidden = true;
        canvas.focus();
        launched.resolve();
      }
      if (m.type === 'audio' && audio) {
        try { await attachRing(audio,{buffer:m.buffer},0,new URL('./p3-audio-worklet.js',import.meta.url)); keepAudioAlive(audio); }
        catch(e) { console.error('Web Audio',e); }
      }
      if (m.type === 'log' && m.level) console.warn(m.text);
      if (m.type === 'error') workerError(m.text);
      if (m.type === 'finished') {
        await store.flush();
        if (m.code === 0) location.reload();
        else workerError(`Движок завершился с кодом ${m.code}.`, `The engine exited with code ${m.code}.`);
      }
    };
    async function launch() {
      gameWorker.postMessage({type:'init',ring,engineBytes},[engineBytes]);
      await migrateSaveNames();
      await store.sendInitialSaves();
      await initialized.promise;
      const rejected = await validateQueuedSaves();
      if (rejected.length) {
        const names = rejected.join(', ');
        throw Object.assign(new Error('Игра не распознала сохранения: '+names), {
          english:'The game could not read these saves: '+names
        });
      }
      try { await playIntros(build.intros); } catch(e) { console.warn('Видео',e); }
      if (worker !== gameWorker) return;
      const r = el('resolution').value;
      const [w,h] = r.split('×').map(Number);
      gameWorker.postMessage({type:'start', language, russian, modern:r === 'saved' ? 0 : r === 'auto' ? 1 : 2,
        w:w||0,h:h||0, monitorW:Math.round(window.screen.width*devicePixelRatio),
        monitorH:Math.round(window.screen.height*devicePixelRatio), audioRate:audio?.sampleRate || 0}, russian ? [russian.tail,russian.pack.buffer] : []);
      await launched.promise;
    }
    await Promise.race([launch(), failure.promise]);
  }
  async function connectGame(load, reportError = folderStatus) {
    if (busy || running) return;
    busy = true; controls(); say('');
    try {
      await store.persist();
      await load();
      library = localStorage.getItem(libraryKey);
      await refreshLibrary();
    } catch(e) {
      if (e.name === 'QuotaExceededError') {
        reportError('Не хватает свободного места для файлов игры.', 'There is not enough storage for the game files.');
      } else {
        reportError(e.message, e.english || 'Could not connect the game files. Please try again.');
      }
    } finally {
      busy = false;
      controls();
    }
  }
  pick.onclick = () => el('folder').click();
  el('folder').onchange = async event => {
    const files = event.target.files;
    if (files.length) await connectGame(() => install(files,folderStatus));
    event.target.value = '';
  };
  el('wasm').onchange = async event => {
    const file = event.target.files[0];
    if (!file || busy || running) return;
    busy = true; controls();
    try {
      await storePrivateEngine(file, build);
      el('module').hidden = true;
      say('Движок подключён. Нажмите «Играть».', 'Engine connected. Select Play.');
    } catch {
      say('Этот файл движка не подходит к версии оболочки.', 'This engine file does not match the launcher version.');
    } finally {
      event.target.value = '';
      busy = false;
      controls();
      if (el('module').hidden) el('play').focus();
    }
  };
  el('import').onclick = () => el('savefiles').click();
  el('savefiles').onchange = async event => {
    if (!event.target.files.length || busy || running) return;
    busy = true; controls();
    try {
      const reasons = {
        exists:['уже добавлено','already added'],
        invalid:['неверный размер','invalid size'],
        size:['неверный размер','invalid size'],
        extension:['нужен файл .pat или .pst','expected a .pat or .pst file']
      };
      const messages = [], messagesEn = [];
      for (const file of event.target.files) {
        const candidate = await playableSave(file);
        const existing = await store.fileHandle(`${store.saveDir}/${candidate.name}`, false);
        const result = existing ? {reason:'exists'} : await pendingSaves.importFile(candidate);
        const [ru,en] = result.ok ? ['проверим при запуске','will be verified when you play'] : reasons[result.reason];
        const label = candidate.name === file.name ? file.name : `${file.name} → ${candidate.name}`;
        messages.push(label + ' — ' + ru);
        messagesEn.push(label + ' — ' + en);
      }
      await showSaves(); saveStatus(messages.join(' · '), messagesEn.join(' · '));
    } catch(e) { saveStatus(e.message, 'Could not add the selected saves.'); }
    finally { event.target.value = ''; busy = false; controls(); }
  };
  el('play').onclick = async () => {
    if (!haveGame || busy || running) return;
    busy = true; controls(); say('');
    try {
      try { audio = await createAudioContext(); } catch { audio = null; }
      const engineFile = await gameEngine();
      if (!engineFile) return;
      el('module').hidden = true;
      let russian;
      if (language === 'rus') {
        showProgress('Готовим русский перевод…', 'Preparing Russian localization…');
        const dir = await gameDir();
        if (files.has(russianPatch) && !build.bundledRussianResources) {
          try {
            await ensureRussianArchive(dir);
            files.add(russianArchive);
          } catch (error) {
            console.warn('Could not prepare the full Russian localization:', error);
            if (error.name === 'QuotaExceededError') {
              throw Object.assign(new Error('Для русского перевода не хватает места. Освободите место на устройстве и нажмите «Играть» ещё раз.'), {
                english:'There is not enough storage for Russian localization. Free up space on this device and select Play again.'
              });
            }
            throw Object.assign(new Error('Не удалось подготовить полный русский перевод. Нажмите «Играть», чтобы повторить.', {cause:error}), {
              english:'The full Russian localization could not be prepared. Select Play to try again.'
            });
          }
        }
        const {russianResources} = await import('./russian-text.js');
        russian = await russianResources(dir, files.has(russianArchive));
      }
      showProgress('Запускаем игру…', 'Starting the game…');
      await startGame(engineFile, russian);
    } catch(e) {
      say(e.message, e.english || 'Could not start the game. Select Play to try again.');
    } finally {
      if (!running) closeGame();
      el('engine-progress').hidden = true;
      busy = false;
      controls();
    }
  };
  const fullButton = el('full');
  const gameTools = fullButton.parentElement;
  const stage = el('stage');
  const touchDevice = navigator.maxTouchPoints > 0 || matchMedia('(any-pointer: coarse)').matches;
  touchRight.hidden = !touchDevice;
  const ipad = /iPad/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
  const tabletViewport = matchMedia('(min-width: 600px) and (min-height: 600px)');
  const nextEvent = el('next-event');
  const positionTools = () => {
    const desktopOrTablet = !touchDevice || ipad || tabletViewport.matches;
    gameTools.toggleAttribute('data-fullscreen-top',desktopOrTablet);
    nextEvent.hidden = !desktopOrTablet;
  };
  tabletViewport.addEventListener('change',positionTools);
  positionTools();
  // Fullscreen touch gestures on iOS can trigger the browser's typing warning.
  const appleTouch = ipad || /iPhone|iPod/.test(navigator.userAgent);
  const fitViewport = appleTouch || !document.fullscreenEnabled;
  if (fitViewport) setSiteLabel(fullButton,'Развернуть игру в окне браузера','Expand the game in the browser window');
  const full = () => {
    if (fitViewport) {
      fullButton.setAttribute('aria-pressed',String(stage.toggleAttribute('data-fit-viewport')));
      return;
    }
    return document.fullscreenElement ? document.exitFullscreen() : stage.requestFullscreen();
  };
  fullButton.onclick = full;
  for (const [id,code] of [['slow-time','NumpadSubtract'],['fast-time','NumpadAdd'],['next-event','F12']]) {
    const vk = vkOf(code);
    el(id).onclick = () => {
      if (running && push(ring,4,vk,1)) push(ring,4,vk,0);
    };
  }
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
  document.addEventListener('fullscreenchange', () => {
    if (!fitViewport) fullButton.setAttribute('aria-pressed', String(document.fullscreenElement === stage));
    refreshEdge();
  });
  function move(e) {
    if ((e.pointerType === 'touch' && !e.isPrimary)) return;
    const box = canvas.getBoundingClientRect();
    push(ring,1,normalizedPoint(e.clientX-box.left,box.width),normalizedPoint(e.clientY-box.top,box.height));
    hover = e;
    updateEdge(e, box);
  }
  function releaseTouch(e) {
    if (touchPress?.id !== e.pointerId) return;
    push(ring,2,touchPress.button,0);
    touchPress = undefined;
  }
  canvas.onpointermove = move;
  canvas.onpointerenter = move;
  canvas.onpointerleave = clearEdge;
  canvas.onpointercancel = e => { releaseTouch(e); clearEdge(); };
  canvas.onlostpointercapture = releaseTouch;
  canvas.onpointerdown = e => {
    const touch = e.pointerType === 'touch';
    if (touch && !e.isPrimary) return;
    canvas.setPointerCapture(e.pointerId);
    move(e);
    const button = touch ? (rightClickEnabled() ? 2 : 0) : e.button;
    if (push(ring,2,button,1) && touch) touchPress = {id:e.pointerId,button};
    e.preventDefault();
  };
  canvas.onpointerup = e => {
    move(e);
    if (e.pointerType === 'touch') releaseTouch(e);
    else push(ring,2,e.button,0);
    e.preventDefault();
  };
  canvas.oncontextmenu = e => e.preventDefault();
  canvas.addEventListener('wheel', event => {
    const steps = -Math.sign(event.deltaY);
    if (steps) push(ring, 3, steps * 120);
    event.preventDefault();
  }, {passive:false});
  for (const type of ['keyup','keydown']) window.addEventListener(type,e=>{
    if (!running || e.metaKey) return;
    if (e.altKey && e.code === 'Enter') { if (type === 'keydown' && !e.repeat) full(); e.preventDefault(); return; }
    if ((e.code === 'Enter' || e.code === 'Space') && e.target?.closest?.('.game-tools')) return;
    const vk = vkOf(e.code); if (vk) {push(ring,4,vk,Number(type === 'keydown'));e.preventDefault();}
  });
  document.addEventListener('visibilitychange', clearEdge);
  window.onblur = () => { clearEdge(); push(ring,5,0); };
  window.onfocus = () => push(ring,5,1);
  window.addEventListener('pagehide',()=>push(ring,6));
  await refreshLibrary();
  await showSaves();
  say('');
  controls();
}
