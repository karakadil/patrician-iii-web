import {siteText} from './site-language.js';

export async function playIntros(urls = []) {
  if (!urls.length) return;
  const dialog = document.createElement('dialog');
  dialog.setAttribute('aria-label',siteText('Вступление Patrician III','Patrician III intro'));
  dialog.style.cssText = 'position:fixed;inset:0;width:100vw;height:100dvh;max-width:none;max-height:none;box-sizing:border-box;margin:0;border:0;padding:0;background:black;color:white;';
  const video = document.createElement('video');
  video.playsInline = true;
  video.style.cssText = 'display:block;width:100%;height:100%;object-fit:contain;';
  const skip = document.createElement('button');
  skip.textContent = siteText('Пропустить вступление','Skip intro');
  skip.style.cssText = 'position:absolute;right:1rem;bottom:1rem;';
  const resume = document.createElement('button');
  resume.textContent = siteText('Воспроизвести','Play intro');
  resume.style.cssText = 'position:absolute;left:50%;top:50%;transform:translate(-50%,-50%);';
  resume.hidden = true;
  dialog.append(video,resume,skip);
  document.body.append(dialog);
  const cancel = new AbortController();
  dialog.addEventListener('cancel', event => {event.preventDefault(); cancel.abort();});
  skip.onclick = () => cancel.abort();
  try {
    dialog.showModal();
    skip.focus();
    for (const source of urls) {
      if (cancel.signal.aborted) break;
      let file;
      try {
        const response = await fetch(source, {signal:cancel.signal});
        if (!response.ok) continue;
        file = await response.blob();
      } catch { continue; }
      if (cancel.signal.aborted) break;
      const url = URL.createObjectURL(file);
      try {
        await new Promise(done => {
          const listeners = new AbortController();
          const finish = () => {
            listeners.abort();
            cancel.signal.removeEventListener('abort',finish);
            done();
          };
          const play = () => video.play().then(() => {resume.hidden = true;}).catch(error => {
            if (error.name !== 'NotAllowedError') return finish();
            resume.hidden = false;
            resume.focus();
          });
          video.addEventListener('ended',finish,{signal:listeners.signal});
          video.addEventListener('error',finish,{signal:listeners.signal});
          cancel.signal.addEventListener('abort',finish,{once:true});
          resume.onclick = play;
          resume.hidden = true;
          video.src = url;
          play();
        });
      } finally {
        video.pause();
        video.removeAttribute('src');
        video.load();
        URL.revokeObjectURL(url);
      }
    }
  } finally {
    dialog.close();
    dialog.remove();
  }
}
