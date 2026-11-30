import {setSiteText} from './site-language.js';

const status = document.querySelector('#message');
const say = (ru, en) => setSiteText(status, ru, en);
async function boot() {
  if (!isSecureContext || !('serviceWorker' in navigator) || !navigator.storage?.getDirectory) {
    say('Откройте страницу через HTTPS или localhost в браузере с поддержкой OPFS.',
      'Open the site over HTTPS or localhost in a browser that supports OPFS.');
    return;
  }
  const previousController = navigator.serviceWorker.controller;
  let registration = await navigator.serviceWorker.getRegistration();
  if (!registration?.active) registration = await navigator.serviceWorker.register('./sw.js');
  else if (navigator.onLine) await registration.update().catch(()=>{});
  const pending = registration.installing || registration.waiting
    || (registration.active?.state === 'activating' ? registration.active : null);
  if (pending) {
    await new Promise((resolve,reject)=>{
      function changed() {
        if (pending.state !== 'activated' && pending.state !== 'redundant') return;
        pending.removeEventListener('statechange',changed);
        if (pending.state === 'activated' || registration.active) resolve();
        else reject(new Error('Не удалось сохранить файлы приложения. Проверьте соединение и свободное место.'));
      }
      pending.addEventListener('statechange',changed);
      changed();
    });
  }
  await navigator.serviceWorker.ready;
  if (previousController && previousController !== navigator.serviceWorker.controller) {
    location.reload();
    return;
  }
  if (!crossOriginIsolated) {
    if (sessionStorage.getItem('p3-isolation-reload')) throw new Error('Для игры требуется изоляция контекста COOP/COEP. Проверьте заголовки хостинга.');
    sessionStorage.setItem('p3-isolation-reload','1');
    location.reload();
    return;
  }
  sessionStorage.removeItem('p3-isolation-reload');
  const {startLauncher} = await import('./launcher.js');
  say('Ожидаем доступ к игровой библиотеке. Если игра открыта в другой вкладке, закройте её.',
    'Waiting for the game library. If the game is open in another tab, close it.');
  await navigator.locks.request('p3-active-game',async ()=>{
    say('Проверяем папку игры…', 'Checking the game folder…');
    await startLauncher();
    await new Promise(()=>{});
  });
}
boot().catch(e=>{say(e.message, 'Could not open the launcher. Reload the page and try again.');});
