import {spawn} from 'node:child_process';
import {access, mkdir, rename, rm} from 'node:fs/promises';
import {join, resolve} from 'node:path';
import {fileURLToPath} from 'node:url';
import {randomUUID} from 'node:crypto';
import {parseArgs} from 'node:util';

const usage = 'node tools/intros.mjs "<папка Patrician III>" [--ffmpeg "<путь к ffmpeg>"]';
const out = fileURLToPath(new URL('../private/intros/', import.meta.url));

async function findFfmpeg(explicit) {
  if (explicit) return explicit;
  if (process.platform === 'win32') {
    for (const sub of ['ShareX/ffmpeg.exe', 'Streamlabs OBS/resources/app.asar.unpacked/node_modules/obs-studio-node/ffmpeg.exe']) {
      const path = join(process.env.ProgramFiles || 'C:/Program Files', sub);
      try { await access(path); return path; } catch { /* Try the next installed encoder. */ }
    }
  }
  return 'ffmpeg';
}

function transcode(exe, input, output) {
  return new Promise((done, fail) => {
    const child = spawn(exe, ['-nostdin','-hide_banner','-loglevel','error','-n',
      '-i',input,'-map','0:v:0','-map','0:a:0?','-c:v','libx264','-threads','4',
      '-preset','fast','-crf','17','-pix_fmt','yuv420p','-c:a','aac','-b:a','192k',
      '-movflags','+faststart',output], {stdio:'inherit', windowsHide:true});
    child.once('error',fail);
    child.once('exit',(code,signal) => code === 0 ? done() : fail(new Error(`FFmpeg: ${signal || code}`)));
  });
}

async function main() {
  const {values, positionals} = parseArgs({allowPositionals:true,
    options:{ffmpeg:{type:'string'},help:{type:'boolean'}}});
  if (values.help) return console.log(usage);
  if (positionals.length !== 1) throw new Error(usage);
  const game = resolve(positionals[0]);
  const exe = await findFfmpeg(values.ffmpeg);
  const names = ['Intro_1','Intro_2','Intro_3'];
  for (const name of names) await access(join(game,name+'.bik'));
  await mkdir(out,{recursive:true});
  for (const name of names) {
    const temp = join(out,name+'.'+randomUUID()+'.mp4');
    try {
      console.log('Преобразование ' + name + '.bik');
      await transcode(exe,join(game,name+'.bik'),temp);
      await rename(temp,join(out,name+'.mp4'));
    } finally {
      await rm(temp,{force:true});
    }
  }
  console.log(out);
}

main().catch(error => { console.error(error.message); process.exitCode = 1; });
