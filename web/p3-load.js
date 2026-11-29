const manifest = async () => (await fetch(new URL('build.json',import.meta.url))).json();
async function handle(create) {
  return (await navigator.storage.getDirectory()).getFileHandle('private-engine.wasm',{create});
}
export async function checkPrivateEngine() {
  const file = await (await handle(false)).getFile();
  const build = await manifest();
  return file.size === build.size && (await digest(file)) === build.sha256;
}
async function digest(file) {
  const hash = await crypto.subtle.digest('SHA-256',await file.arrayBuffer());
  return [...new Uint8Array(hash)].map(x=>x.toString(16).padStart(2,'0')).join('');
}
export async function storePrivateEngine(file) {
  const build = await manifest();
  if (file.size !== build.size || await digest(file) !== build.sha256)
    throw new Error('Контрольная сумма не совпадает с версией этой оболочки.');
  await file.stream().pipeTo(await (await handle(true)).createWritable());
}
export async function loadP3Module() {
  const build = await manifest();
  if (build.embedded) return WebAssembly.compileStreaming(fetch(new URL('p3_web.wasm',import.meta.url)));
  const file = await (await handle(false)).getFile();
  return WebAssembly.compile(await file.arrayBuffer());
}
