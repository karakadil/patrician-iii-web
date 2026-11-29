import { unpackStream } from './packed.mjs'

function fail(reason) {
  throw new Error(`AIM: ${reason}`)
}

function imageHeader(bytes) {
  if (bytes.length < 60 || bytes[0] !== 65 || bytes[1] !== 73 || bytes[2] !== 77 || bytes[3] !== 0) {
    fail('ошибка сигнатуры или неполный заголовок')
  }
  const fields = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
  if (bytes[4] !== 3 || fields.getUint32(5, true) !== bytes.length - 4
      || fields.getUint32(42, true) !== bytes.length - 41) fail('неизвестная структура контейнера')
  return fields
}

// Blocks start with the occupied length, followed by the signed unpacked
// length. The occupied length includes the second length and alignment bytes.
function blockReader(bytes, start) {
  const fields = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
  let cursor = start
  return function readPlane(length) {
    const plane = new Uint8Array(length)
    for (let written = 0; written < length;) {
      if (cursor + 8 > bytes.length) fail('обрыв заголовка блока')
      const stored = fields.getUint32(cursor, true)
      const signed = fields.getInt32(cursor + 4, true)
      const size = Math.abs(signed)
      const end = cursor + 4 + stored
      if (!size || size > length - written || stored < 4 || end > bytes.length) fail('неверный размер блока')
      const payload = bytes.subarray(cursor + 8, end)
      if (signed < 0 && payload.length < size) fail('обрыв несжатого блока')
      plane.set(signed < 0 ? payload.subarray(0, size) : unpackStream(payload, 0, size).bytes, written)
      written += size
      cursor = end
    }
    return plane
  }
}

/** Some town overviews embed an intact JPEG for the browser's native decoder. */
export function aimJpeg(bytes) {
  imageHeader(bytes)
  if (bytes[41] !== 30) return null
  if (bytes[60] !== 255 || bytes[61] !== 216) fail('повреждён JPEG')
  return bytes.subarray(60)
}

// The sixteen texels in a BC2 block have independent 4-bit alpha and share
// two RGB565 endpoints. Color selectors and alpha nibbles are in raster order.
function decodeBc2(bytes, fields) {
  const width = fields.getUint32(47, true)
  const height = fields.getUint32(51, true)
  if (!width || !height || width * height > 16 * 1024 * 1024) fail('недопустимый размер текстуры')
  const blocksWide = Math.ceil(width / 4)
  const length = blocksWide * Math.ceil(height / 4) * 16
  let pixels
  if (bytes[46] & 1) {
    if (fields.getUint32(55, true) !== length) fail('неверный размер BC2')
    pixels = blockReader(bytes, 59)(length)
  } else {
    pixels = bytes.subarray(55)
    if (pixels.length !== length) fail('обрыв текстуры BC2')
  }
  const view = new DataView(pixels.buffer, pixels.byteOffset, pixels.byteLength)
  const data = new Uint8ClampedArray(width * height * 4)
  const colors = new Uint8Array(12)
  for (let block = 0; block < length / 16; block++) {
    const pos = block * 16
    for (let c = 0; c < 2; c++) {
      const rgb = view.getUint16(pos + 8 + c * 2, true)
      const r = rgb >>> 11
      const g = (rgb >>> 5) & 63
      const b = rgb & 31
      colors[c * 3] = (r << 3) | (r >>> 2)
      colors[c * 3 + 1] = (g << 2) | (g >>> 4)
      colors[c * 3 + 2] = (b << 3) | (b >>> 2)
    }
    for (let c = 0; c < 3; c++) {
      colors[6 + c] = (2 * colors[c] + colors[3 + c]) / 3
      colors[9 + c] = (colors[c] + 2 * colors[3 + c]) / 3
    }
    const selectors = view.getUint32(pos + 12, true)
    for (let j = 0; j < 16; j++) {
      const x = (block % blocksWide) * 4 + j % 4
      const y = Math.floor(block / blocksWide) * 4 + Math.floor(j / 4)
      if (x >= width || y >= height) continue
      const i = (y * width + x) * 4
      const color = ((selectors >>> (2 * j)) & 3) * 3
      data[i] = colors[color]
      data[i + 1] = colors[color + 1]
      data[i + 2] = colors[color + 2]
      data[i + 3] = ((pixels[pos + (j >>> 1)] >>> ((j & 1) * 4)) & 15) * 17
    }
  }
  return { width, height, data }
}

/** Decode the primary full-resolution color surface. Rows are top down. */
export function decodeAim(bytes) {
  const fields = imageHeader(bytes)
  const kind = bytes[41]
  if (kind === 26) return decodeBc2(bytes, fields)
  const indexed = kind === 34
  const direct = kind === 33
  const raw = kind === 22
  if (!indexed && !direct && !raw) fail(`тип изображения 0x${kind.toString(16)} не поддерживается`)
  const dimOffset = indexed ? 50 : direct ? 51 : 47
  if (bytes.length < dimOffset + 12) fail('обрезанные размеры изображения')
  const width = fields.getUint32(dimOffset, true)
  const height = fields.getUint32(dimOffset + 4, true)
  const stride = fields.getUint32(dimOffset + 8, true)
  const bpp = indexed ? 1 : direct ? 4 : 3
  if (!width || !height || width * height > 16 * 1024 * 1024
      || stride < width * bpp || stride * height > 64 * 1024 * 1024) fail('недопустимые размеры поверхности')
  const start = dimOffset + 12
  const readPlane = blockReader(bytes, start)
  let palette, pixels, planes
  if (indexed) {
    palette = readPlane(1024)
    pixels = readPlane(stride * height)
  } else if (direct && bytes[46] === 2) {
    planes = Array.from({ length: 4 }, () => readPlane(width * height))
  } else if (direct && bytes[46] === 6) {
    pixels = readPlane(stride * height)
  } else if (raw) {
    pixels = bytes.subarray(start)
    if (pixels.length < stride * height) fail('обрыв RGB-поверхности')
  } else {
    fail('неподдерживаемая раскладка цветовых каналов')
  }
  const data = new Uint8ClampedArray(width * height * 4)
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const i = y * width + x
      const out = 4 * i
      if (planes) {
        data[out] = planes[2][i]
        data[out + 1] = planes[1][i]
        data[out + 2] = planes[0][i]
        data[out + 3] = planes[3][i]
      } else {
        const p = y * stride + x * bpp
        const src = indexed ? palette : pixels
        const k = indexed ? pixels[p] * 4 : p
        data[out] = src[k + 2]
        data[out + 1] = src[k + 1]
        data[out + 2] = src[k]
        const key = indexed && src[k] === 255 && src[k + 1] === 0 && src[k + 2] === 255
        data[out + 3] = raw ? 255 : key ? 0 : src[k + 3]
      }
    }
  }
  return { width, height, data }
}
