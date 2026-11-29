const status = document.querySelector('#message');
async function boot() {
  if (!isSecureContext || !('serviceWorker' in navigator) || !navigator.storage?.getDirectory)
    throw new Error('Откройте страницу через HTTPS или localhost в браузере с поддержкой OPFS.');
  let registration = await navigator.serviceWorker.getRegistration();
  if (!registration?.active) registration = await navigator.serviceWorker.register('./sw.js');
  else if (navigator.onLine) registration.update().catch(()=>{});
  const installing = registration.installing;
  if (!registration.active && installing) {
    await new Promise((resolve,reject)=>{
      function changed() {
        if (installing.state === 'activated') resolve();
        if (installing.state === 'redundant') reject(new Error('Не удалось сохранить файлы приложения. Проверьте соединение и свободное место.'));
      }
      installing.addEventListener('statechange',changed);
      changed();
    });
  }
  await navigator.serviceWorker.ready;
  if (!crossOriginIsolated) {
    if (sessionStorage.getItem('p3-isolation-reload')) throw new Error('Для игры требуется изоляция контекста COOP/COEP. Проверьте заголовки хостинга.');
    sessionStorage.setItem('p3-isolation-reload','1');
    location.reload();
    return;
  }
  sessionStorage.removeItem('p3-isolation-reload');
  const {startLauncher} = await import('./launcher.js');
  status.textContent = 'Ожидание доступа к игровой библиотеке. Если игра открыта в другой вкладке, закройте её.';
  await navigator.locks.request('p3-active-game',async ()=>{
    status.textContent = 'Подготовка движка…';
    await startLauncher();
    await new Promise(()=>{});
  });
}
boot().catch(e=>{status.textContent=e.message;});
