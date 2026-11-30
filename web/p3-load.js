import {writeOpfs} from './opfs-write.js';

async function handle(create) {
  return (await navigator.storage.getDirectory()).getFileHandle('private-engine.wasm',{create});
}

async function matchesRelease(file, build) {
  if (file.size !== build.size) return false;
  const digest = await crypto.subtle.digest('SHA-256',await file.arrayBuffer());
  const hash = [...new Uint8Array(digest)].map(x=>x.toString(16).padStart(2,'0')).join('');
  return hash === build.sha256;
}

export async function checkPrivateEngine(build) {
  try {
    const file = await (await handle(false)).getFile();
    return {file, current:await matchesRelease(file, build)};
  } catch (error) {
    if (error.name !== 'NotFoundError') throw error;
  }
}

export async function storePrivateEngine(file, build) {
  if (!await matchesRelease(file, build))
    throw new Error('Контрольная сумма не совпадает с версией этой оболочки.');
  await writeOpfs(await handle(true),file.stream());
  return file;
}

async function download(urlPath, size, report) {
  const url = new URL(urlPath, import.meta.url);
  if (url.origin !== new URL(import.meta.url).origin && url.protocol !== 'https:')
    throw new Error('Для загрузки движка с другого сайта требуется HTTPS.');
  const response = await fetch(url, {cache:'no-store', credentials:'omit'});
  if (!response.ok) throw new Error(`Сервер вернул HTTP ${response.status}.`);
  const chunks = [];
  let loaded = 0;
  const reader = response.body.getReader();
  try {
    while (true) {
      const {done,value} = await reader.read();
      if (done) break;
      loaded += value.byteLength;
      if (loaded > size) throw new Error('Размер загрузки превышает размер в манифесте.');
      chunks.push(value);
      report(loaded, size);
    }
  } catch (error) {
    await reader.cancel().catch(()=>{});
    throw error;
  } finally {
    reader.releaseLock();
  }
  return new Blob(chunks);
}

export async function downloadPrivateEngine(build, report) {
  const file = await download(build.engineUrl || 'p3_web.wasm', build.size, report);
  return storePrivateEngine(file, build);
}

export async function loadP3Module(engineBytes) {
  if (!engineBytes) throw new Error('Подключите движок WebAssembly перед запуском игры.');
  return WebAssembly.compile(engineBytes);
}
