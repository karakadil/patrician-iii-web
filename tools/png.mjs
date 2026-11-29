import { writeFile, readFile } from 'node:fs/promises'
import { openAsBlob } from 'node:fs'
import { extname } from 'node:path'
import { deflateSync } from 'node:zlib'
import { pathToFileURL } from 'node:url'
import { aimJpeg, decodeAim } from '../assets/aim.mjs'
import { decodeTga } from '../assets/tga.mjs'
import { readCprIndex } from '../assets/cpr.mjs'

const usage = [
  'node tools/png.mjs <image.aim|image.tga> <new.png>',
  'node tools/png.mjs <archive.cpr> <path/image.aim|path/image.tga> <new.png>'
].join('\n')

function chunk(name, bytes) {
  const block = Buffer.alloc(12 + bytes.length)
  block.writeUInt32BE(bytes.length)
  block.write(name, 4, 4, 'ascii')
  bytes.copy(block, 8)
  let crc = 0xffffffff
  for (const byte of block.subarray(4, 8 + bytes.length)) {
    crc ^= byte
    for (let i = 0; i < 8; i++) crc = (crc >>> 1) ^ ((crc & 1) * 0xedb88320)
  }
  block.writeUInt32BE((~crc) >>> 0, 8 + bytes.length)
  return block
}

export function encodePng({ width, height, data }) {
  const info = Buffer.alloc(13)
  info.writeUInt32BE(width)
  info.writeUInt32BE(height, 4)
  info[8] = 8
  info[9] = 6
  const stride = width * 4
  const rows = Buffer.alloc((1 + stride) * height)
  for (let y = 0; y < height; y++) {
    rows.set(data.subarray(y * stride, (y + 1) * stride), y * (1 + stride) + 1)
  }
  return Buffer.concat([
    Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
    chunk('IHDR', info), chunk('IDAT', deflateSync(rows)), chunk('IEND', Buffer.alloc(0))
  ])
}

async function decodeJpegAim(bytes) {
  const fields = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
  const width = fields.getUint32(52, true)
  const height = fields.getUint32(56, true)
  if (!width || !height || width * height > 16 * 1024 * 1024) throw new Error('Недопустимые размеры JPEG')
  const wasm = await readFile(new URL('./aim-jpeg.wasm', import.meta.url))
  const { instance } = await WebAssembly.instantiate(wasm)
  const { memory, allocate, decode } = instance.exports
  const input = allocate(bytes.length)
  new Uint8Array(memory.buffer, input, bytes.length).set(bytes)
  const result = decode(input, bytes.length)
  if (!result) throw new Error('Ошибка декодирования JPEG в AIM')
  return { width, height, data: new Uint8Array(memory.buffer, result, width * height * 4) }
}

async function run(args) {
  if (args.length !== 2 && args.length !== 3) throw new Error(usage)
  const [source] = args
  const output = args.at(-1)
  let blob = await openAsBlob(source)
  let image = source
  if (args.length === 3) {
    image = args[1].replaceAll('\\', '/')
    const matches = (await readCprIndex(blob)).filter(e => e.path.toLowerCase() === image.toLowerCase())
    if (matches.length !== 1) throw new Error(`Совпадений для ${image}: ${matches.length}`)
    const { offset, size } = matches[0]
    blob = blob.slice(offset, offset + size)
  }
  if (blob.size > 128 * 1024 * 1024) throw new Error('Слишком большой входной файл изображения')
  const bytes = new Uint8Array(await blob.arrayBuffer())
  let surface
  switch (extname(image).toLowerCase()) {
    case '.aim': surface = aimJpeg(bytes) ? await decodeJpegAim(bytes) : decodeAim(bytes); break
    case '.tga': surface = decodeTga(bytes); break
    default: throw new Error(usage)
  }
  await writeFile(output, encodePng(surface), { flag: 'wx' })
  console.log(`${surface.width} × ${surface.height} — ${output}`)
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  run(process.argv.slice(2)).catch(error => {
    console.error(error.message)
    process.exitCode = 1
  })
}
