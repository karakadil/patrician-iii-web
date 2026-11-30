import {createServer} from 'node:http';
import {createReadStream,existsSync} from 'node:fs';
import {stat} from 'node:fs/promises';
import {extname,resolve,sep} from 'node:path';
import {fileURLToPath} from 'node:url';
import {spawn} from 'node:child_process';
const root = fileURLToPath(new URL(process.argv.includes('--shell')?'../public-shell/':'../dist/',import.meta.url));
if (!existsSync(resolve(root,'index.html'))) throw new Error('Сначала запустите npm run build.');
const port = Number(process.env.PORT || 8080);
const mime = {'.html':'text/html; charset=utf-8','.txt':'text/plain; charset=utf-8','.xml':'application/xml; charset=utf-8','.js':'application/javascript','.mjs':'application/javascript','.json':'application/json','.css':'text/css','.wasm':'application/wasm','.png':'image/png','.webp':'image/webp','.mp4':'video/mp4'};
const server = createServer(async(req,res)=>{
  res.setHeader('Cross-Origin-Opener-Policy','same-origin');
  res.setHeader('Cross-Origin-Embedder-Policy','require-corp');
  res.setHeader('Cross-Origin-Resource-Policy','same-origin');
  if (!['GET','HEAD'].includes(req.method)) {res.writeHead(405).end();return;}
  try {
    const url = new URL(req.url,'http://localhost');
    const path = decodeURIComponent(url.pathname);
    if (path === '/eng/' || path === '/eng/index.html' ||
        (path === '/' && /^(en|eng)$/i.test(url.searchParams.get('lang') ?? ''))) {
      res.writeHead(301,{'Location':'/eng'}).end();
      return;
    }
    const page = path === '/' ? '/index.html' : path === '/eng' ? '/eng/index.html' : path;
    const file = resolve(root,'.'+page);
    if (!file.startsWith(resolve(root)+sep) || !mime[extname(file)]) throw new Error();
    const info = await stat(file);
    if (!info.isFile()) throw new Error();
    res.writeHead(200,{'Content-Type':mime[extname(file)],'Content-Length':info.size,'Cache-Control':'no-cache'});
    if (req.method==='HEAD') res.end();
    else createReadStream(file).on('error',()=>res.destroy()).pipe(res);
  } catch {res.writeHead(404).end();}
});
const address = 'http://127.0.0.1:'+port+'/';
const openAfterStart = process.argv.includes('--open') && process.platform === 'win32';
function openBrowser() { spawn('explorer.exe',[address],{stdio:'ignore',windowsHide:true}).unref(); }
server.on('error',async e=>{
  if (e.code === 'EADDRINUSE' && openAfterStart) {
    try {
      const active = await (await fetch(address+'build.json')).json();
      if (active.revision === '21aecded407754423316ea0a4b94d34d9ed0e20c') {openBrowser(); return;}
    } catch { /* The port belongs to a different application. */ }
  }
  console.error(e.message);process.exit(1);
});
server.listen(port,'127.0.0.1',()=>{
  console.log('Patrician III · '+address);
  if (openAfterStart) openBrowser();
});
