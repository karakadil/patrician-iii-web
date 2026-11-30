import {readCprIndex} from './assets/cpr.mjs';
import {decodeAim} from './assets/aim.mjs';

const decoder = new TextDecoder('windows-1251');
const extended = Array.from({length:128}, (_, i) => i + 128);
const characters = extended.map(b => decoder.decode(Uint8Array.of(b)));
const originalCharacters = Array.from({length:95}, (_, i) => String.fromCharCode(32+i))
  .concat(Array.from('°äöüÄÖÜßáéíóúàèìòùâêîôû'));
const encoding = new Map(characters.map((c, i) => [c, extended[i]]));
const hex = b => b.toString(16).padStart(2, '0');

function stringHex(text) {
  return Array.from(text, c => hex(c.codePointAt(0) < 128 ? c.codePointAt(0) : encoding.get(c) ?? 63)).join('');
}

async function archiveFiles(file) {
  const entries = new Map((await readCprIndex(file)).map(e=>[e.path.toLowerCase(), e]));
  return name => {
    const e = entries.get(name.toLowerCase());
    return e && file.slice(e.offset, e.offset + e.size);
  };
}

function fontSections(text) {
  return Array.from(text.matchAll(/^\[Font(\d+)\]([^[]*)/gmi), m => {
    const size = /^Params=(\d+)\s+(\d+)/mi.exec(m[2]);
    const path = /^Font=([^\r\n]+)/mi.exec(m[2]);
    return size && path && {index:+m[1], w:+size[1], h:+size[2], path:path[1].trim()};
  }).filter(Boolean);
}

// Encode the same four-channel AIM variant as the original SGL font textures.
function encodeFont(header, pixels, width, height) {
  const blocks = Math.ceil(pixels.length / 65536);
  const result = new Uint8Array(63 + blocks * 8 + pixels.length);
  if (header) result.set(header.subarray(0,63));
  else {
    result.set([65,73,77,0,3]);
    result.set([108,97,108,97],9);
    result[41] = 0x21;
  }
  const d = new DataView(result.buffer);
  d.setUint32(5,result.length-4,true);
  d.setUint32(42,result.length-41,true);
  result.set([6,8,8,8,8],46);
  d.setUint32(51,width,true); d.setUint32(55,height,true); d.setUint32(59,width*4,true);
  let out = 63;
  for (let at = 0; at < pixels.length; at += 65536) {
    const chunk = pixels.subarray(at, at+65536);
    d.setUint32(out,chunk.length+4,true); d.setInt32(out+4,-chunk.length,true);
    result.set(chunk,out+8); out += 8+chunk.length;
  }
  return result;
}

function fontRule(cell, family, height) {
  if (family) return `${height}px ${family}`;
  const style = cell.path.toLowerCase().includes('elgreco') ? 'bold italic ' : cell.index === 1 ? '' : 'bold ';
  return `${style}${height}px Georgia, "Times New Roman", serif`;
}

function renderFont(cell, family) {
  // The Windows Russian patch uses TrueType files instead of the game's bitmap strips.
  const glyphs = originalCharacters.concat(characters);
  const width = glyphs.length * cell.w;
  const canvas = new OffscreenCanvas(width, cell.h);
  const ctx = canvas.getContext('2d', {willReadFrequently:true});
  ctx.font = fontRule(cell, family, cell.h);
  const bounds = ctx.measureText('Ндgj');
  const height = Math.min(cell.h, cell.h * (cell.h - 2) /
    Math.max(1, bounds.actualBoundingBoxAscent + bounds.actualBoundingBoxDescent));
  ctx.font = fontRule(cell, family, height);
  const metrics = ctx.measureText('Ндgj');
  const baseline = (cell.h + metrics.actualBoundingBoxAscent - metrics.actualBoundingBoxDescent) / 2;
  ctx.fillStyle = 'white';
  for (const [index,char] of glyphs.entries()) {
    const origin = index * cell.w;
    ctx.save();
    ctx.beginPath();
    ctx.rect(origin,0,cell.w,cell.h);
    ctx.clip();
    const bearing = ctx.measureText(char).actualBoundingBoxLeft;
    ctx.fillText(char,origin + Math.max(1,bearing),baseline,cell.w - 2);
    ctx.restore();
  }
  return encodeFont(null,ctx.getImageData(0,0,width,cell.h).data,width,cell.h);
}

// In the Russian release, the Tiepolo fonts have language 1 in the Windows
// Unicode cmap. OpenType reserves this value for Macintosh mappings. OTS
// rejects the entire face. The same map counts its rangeShift one byte short.
// The 256-pair kerning table also has search fields for 128 pairs.
// Correct the table headers in the in-memory copy, preserving the outlines.
function repairFontMap(buffer) {
  const view = new DataView(buffer);
  if (view.byteLength < 12 || view.getUint32(0) !== 0x10000) return buffer;
  let cmap, kern, head;
  const count = view.getUint16(4);
  for (let i = 0; i < count; i++) {
    const record = 12 + i * 16;
    if (record + 16 > buffer.byteLength) return buffer;
    const tag = view.getUint32(record);
    if (tag === 0x636d6170) cmap = record;
    if (tag === 0x6b65726e) kern = record;
    if (tag === 0x68656164) head = view.getUint32(record + 8);
  }
  if (!cmap || !head || head + 12 > buffer.byteLength) return buffer;
  const start = view.getUint32(cmap + 8), length = view.getUint32(cmap + 12);
  if (length < 4 || start + length > buffer.byteLength) return buffer;
  const tables = view.getUint16(start + 2);
  if (4 + 8 * tables > length) return buffer;
  let changed = false;
  for (let i = 0; i < tables; i++) {
    const record = start + 4 + i * 8, table = start + view.getUint32(record + 4);
    if (![0, 3].includes(view.getUint16(record)) || table + 6 > start + length) continue;
    if (view.getUint16(table) === 4 && table + 14 <= start + length && view.getUint16(table + 4) !== 0) {
      view.setUint16(table + 4, 0);
      const segmentBytes = view.getUint16(table + 6);
      view.setUint16(table + 12, segmentBytes - view.getUint16(table + 8));
      changed = true;
    }
  }
  if (changed) {
    function checksum(at, size) {
      let sum = 0;
      for (let i = 0; i < size; i++) sum = (sum + view.getUint8(at+i) * 2 ** (24 - 8*(i%4))) >>> 0;
      return sum;
    }
    view.setUint32(cmap + 4, checksum(start,length));
    if (kern) {
      const at = view.getUint32(kern + 8), size = view.getUint32(kern + 12);
      if (size >= 18 && at + size <= buffer.byteLength && view.getUint32(at) === 1 &&
          view.getUint16(at + 8) === 1 && view.getUint16(at + 10) === 256 &&
          view.getUint16(at + 12) === 768 && view.getUint16(at + 14) === 7) {
        view.setUint16(at + 12, 1536);
        view.setUint16(at + 14, 8);
        view.setUint16(at + 16, 0);
        view.setUint32(kern + 4, checksum(at,size));
      }
    }
    view.setUint32(head + 8, 0);
    view.setUint32(head + 8, (0xb1b0afba - checksum(0,buffer.byteLength)) >>> 0);
  }
  return buffer;
}

function extendFont(bytes, cell, family) {
  const {width, height, data} = decodeAim(bytes);
  // The charset supplied by the English EXE has 118 slots. The later slots
  // in 'X' override Latin-1 characters sharing a byte value with Cyrillic.
  if (width !== 118*cell.w || height !== cell.h || bytes[41] !== 0x21)
    throw new Error('Неизвестный формат игрового шрифта ' + cell.path);
  const newWidth = width + extended.length * cell.w;
  const pixels = new Uint8Array(newWidth * height * 4);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const a = (y*width+x)*4, b = (y*newWidth+x)*4;
      pixels[b]=data[a+2]; pixels[b+1]=data[a+1]; pixels[b+2]=data[a]; pixels[b+3]=data[a+3];
    }
  }
  // O and o provide separate references for cap height, x-height and stroke
  // density. The Russian installation supplies the same TTF for two different
  // bitmap weights, so a font name alone cannot reproduce both roles.
  function reference(letter) {
    const start = (letter.charCodeAt(0)-32)*cell.w;
    let top=height, bottom=-1, left=cell.w, right=-1, ink=0, sample=0;
    for (let y=0; y<height; y++) for (let x=0; x<cell.w; x++) {
      const at=4*(y*width+start+x), alpha=data[at+3];
      ink+=alpha/255;
      if (alpha>100) {
        top=Math.min(top,y); bottom=Math.max(bottom,y);
        left=Math.min(left,x); right=Math.max(right,x);
        if (alpha>=data[sample+3]) sample=at;
      }
    }
    return {left,bottom,width:right-left+1,height:bottom-top+1,ink,sample};
  }
  const scale=4;
  const scratch=new OffscreenCanvas(cell.w*scale,height*scale);
  const ctx=scratch.getContext('2d',{willReadFrequently:true});
  const decorative=cell.path.toLowerCase().includes('elgreco');
  ctx.font=fontRule(cell,family,100);
  ctx.fillStyle='white';
  ctx.strokeStyle='white';
  function paint(ch, style, trim) {
    ctx.clearRect(0,0,scratch.width,scratch.height);
    ctx.save();
    ctx.scale(scale,scale);
    ctx.translate(style.left,style.baseline);
    ctx.scale(style.sx,style.sy);
    const limit=(cell.w-style.left)/style.sx;
    ctx.fillText(ch,0,0,limit);
    if (trim>0) {
      ctx.globalCompositeOperation='destination-out';
      ctx.lineWidth=2*trim/style.sy;
      ctx.strokeText(ch,0,0,limit);
    }
    ctx.restore();
    return ctx.getImageData(0,0,scratch.width,scratch.height).data;
  }
  function calibrate(latin,twin) {
    const ref=reference(latin), metrics=ctx.measureText(twin);
    const sx=ref.width/Math.max(1,metrics.actualBoundingBoxLeft+metrics.actualBoundingBoxRight);
    const sy=ref.height/Math.max(1,metrics.actualBoundingBoxAscent+metrics.actualBoundingBoxDescent);
    const style={left:ref.left+metrics.actualBoundingBoxLeft*sx,
      baseline:ref.bottom+1-metrics.actualBoundingBoxDescent*sy,sx,sy,trim:0};
    if (decorative) return style;
    let lo=0, hi=1;
    for (let i=0;i<7;i++) {
      const mid=(lo+hi)/2, rgba=paint(twin,style,mid);
      let ink=0;
      for(let j=3;j<rgba.length;j+=4) ink+=rgba[j];
      if (ink/(255*scale*scale)>ref.ink) lo=mid;
      else hi=mid;
    }
    style.trim=lo;
    return style;
  }
  // El Greco's calligraphic capitals and flourishes have individual
  // proportions. Keep one baseline and scale for the entire title.
  const upper=decorative ? calibrate('H','Н') : calibrate('O','О');
  const lower=decorative ? upper : calibrate('o','о');
  const sample=reference('H').sample;
  const latinTwins = new Map(Array.from('АВЕКМНОРСТХаеорсух', (ch,i) => [ch,'ABEKMHOPCTXaeopcyx'[i]]));
  for (let i=0;i<characters.length;i++) {
    const ch=characters[i], dstX=width+i*cell.w;
    const twin=(!decorative || !family) && latinTwins.get(ch);
    if (twin) {
      const sourceX=(twin.charCodeAt(0)-32)*cell.w;
      for(let y=0;y<height;y++) {
        const src=4*(y*newWidth+sourceX), dst=4*(y*newWidth+dstX);
        pixels.copyWithin(dst,src,src+4*cell.w);
      }
      continue;
    }
    const style=ch!==ch.toUpperCase() ? lower : upper;
    const rgba=paint(ch,style,style.trim);
    for(let y=0;y<height;y++) for(let x=0;x<cell.w;x++) {
      let alpha=0;
      for(let j=0;j<scale;j++) for(let k=0;k<scale;k++)
        alpha+=rgba[4*((y*scale+j)*scratch.width+x*scale+k)+3];
      if (!alpha) continue;
      const at=4*(y*newWidth+dstX+x);
      pixels[at]=data[sample+2]; pixels[at+1]=data[sample+1]; pixels[at+2]=data[sample];
      pixels[at+3]=Math.round(alpha/(scale*scale));
    }
  }
  return encodeFont(bytes,pixels,newWidth,height);
}

function archiveTail(offset, entries) {
  const used = entries.reduce((sum,[name])=>sum+13+name.length,16);
  const header = new Uint8Array(Math.ceil(used/4096)*4096);
  const view = new DataView(header.buffer);
  const parts = [header];
  let pos=16, payload=0;
  for (const [path, bytes] of entries) {
    const name=Uint8Array.from(path.replaceAll('/','\\'), c=>c.charCodeAt(0));
    view.setUint32(pos, offset+header.length+payload,true);
    view.setUint32(pos+4,bytes.length,true); view.setUint32(pos+8,1,true);
    header.set(name,pos+12); pos+=13+name.length;
    const padding=(32-bytes.length%32)%32;
    parts.push(bytes,new Uint8Array(padding)); payload+=bytes.length+padding;
  }
  view.setUint32(0,header.length,true); view.setUint32(4,pos,true);
  view.setUint32(8,entries.length,true); view.setUint32(12,payload,true);
  return new Blob(parts).arrayBuffer();
}

async function localPack(dir) {
  for (const path of ['idioma/rus.pack','rus.pack']) {
    try {
      const parts=path.split('/');
      const folder=parts.length===2 ? await dir.getDirectoryHandle(parts[0]) : dir;
      return await (await (await folder.getFileHandle(parts.at(-1))).getFile()).text();
    } catch(e) { if(e.name!=='NotFoundError') throw e; }
  }
  return '';
}

async function bundledEntries(eng) {
  const response = await fetch('./ru-resources.json');
  if (!response.ok) throw new Error('Не удалось открыть встроенный русский перевод.');
  const resources = await response.json();
  if (resources.length) return resources.map(([name,b64]) => [name, Uint8Array.from(atob(b64), c=>c.charCodeAt(0))]);
  // The distributable shell can run against just the English installation.
  // Keep the guild and tavern records after the 40 map labels in this table.
  const names = 'Эдинбург|Ньюкасл|Скарборо|Бостон|Лондон|Брюгге|Харлем|Харлинген|Гронинген|Кёльн|Бремен|Рипен|Гамбург|Фленсбург|Любек|Росток|Берген|Ставангер|Тёнсберг|Осло|Ольборг|Гётеборг|Нествед|Мальмё|Охус|Стокгольм|Висби|Хельсинки|Штеттин|Рюгенвальде|Гданьск|Торунь|Кёнигсберг|Мемель|Виндава|Рига|Пернау|Ревель|Ладога|Новгород'.split('|');
  const source = await eng('scripts/namenstaedte_eng.txt').arrayBuffer();
  const bytes = new Uint8Array(source);
  let end=0;
  for (const name of names) {
    end=bytes.indexOf(10,end)+1;
    if (!end) throw new Error('Не удалось прочитать названия городов.');
  }
  const labels = Uint8Array.from(names.join('\r\n')+'\r\n', c=>encoding.get(c) ?? c.charCodeAt(0));
  return [['scripts/NamenStaedte_rus.txt',new Uint8Array(await new Blob([labels,bytes.subarray(end)]).arrayBuffer())]];
}

export async function russianResources(dir, installed) {
  const base = await (await dir.getFileHandle('p2arch0_eng.cpr')).getFile();
  const ru = installed ? await (await dir.getFileHandle('p2arch0_rus.cpr')).getFile() : null;
  const [eng, saved, textResponse, tooltipResponse] = await Promise.all([
    archiveFiles(base),localPack(dir),fetch('./ru-text.json'),fetch('./ru-tooltips.json')
  ]);
  if (!textResponse.ok || !tooltipResponse.ok) throw new Error('Не удалось прочитать перевод игровых окон.');
  const [text, tooltips] = await Promise.all([textResponse.json(),tooltipResponse.json()]);
  const entries = ru ? [] : await bundledEntries(eng);
  const sources = new Map(entries.map(([name,bytes])=>[name.toLowerCase(),new Blob([bytes])]));
  const rus = ru ? await archiveFiles(ru) : name=>sources.get(name.toLowerCase());
  // Some Russian installations keep only an add-on entry in the English archive.
  const fontSource = name => eng(name) ?? rus(name);
  const localizedFonts = rus('scripts/ttffonts.ini');
  const specs = localizedFonts ? fontSections(await localizedFonts.text()) : [];
  const definitions = fontSource('scripts/fonts.ini');
  if (!definitions) throw new Error('В ресурсах игры не найдены настройки шрифтов.');
  const cells = fontSections(await definitions.text());
  const loaded = new Map();
  try {
    for (const cell of cells) {
      const ttf = specs.find(f=>f.index===cell.index)?.path;
      if (ttf && !loaded.has(ttf) && rus(ttf)) {
        try {
          const face = new FontFace('P3Russian'+cell.index, repairFontMap(await rus(ttf).arrayBuffer()));
          await face.load(); document.fonts.add(face); loaded.set(ttf,face);
        }
        catch { loaded.set(ttf,null); } // Legacy TrueType rejected by this browser.
      }
      const file = fontSource(cell.path);
      const family = loaded.get(ttf)?.family;
      const bitmap = file ? extendFont(new Uint8Array(await file.arrayBuffer()),cell,family) : renderFont(cell,family);
      entries.push([cell.path,bitmap]);
    }
  } finally { for (const face of loaded.values()) if(face) document.fonts.delete(face); }
  const lines = Object.entries(text).map(([addr,value]) => 'S '+addr+' '+stringHex(value));
  for (const [id,value] of Object.entries(tooltips)) lines.push('R '+Number(id).toString(16)+' '+stringHex(value));
  // User-supplied translations take precedence. The generated atlases define X.
  lines.push(saved, 'X 0 '+extended.map(hex).join(''));
  let tail = await archiveTail(ru?.size ?? 32, entries);
  if (!ru) {
    const signature = new Uint8Array(32);
    signature.set(new TextEncoder().encode('ASCARON_ARCHIVE V0.9'));
    tail = await new Blob([signature,tail]).arrayBuffer();
  }
  return {tail, standalone:!ru, pack:new TextEncoder().encode(lines.join('\n'))};
}
