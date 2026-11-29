import assert from 'node:assert/strict'
import test from 'node:test'
import { aimJpeg, decodeAim } from '../assets/aim.mjs'
import { encodePng } from '../tools/png.mjs'
import { inflateSync } from 'node:zlib'

function image(type, body) {
  const bytes = Buffer.alloc(46 + body.length)
  bytes.write('AIM\0')
  bytes[4] = 3
  bytes.writeUInt32LE(bytes.length - 4, 5)
  bytes[41] = type
  bytes.writeUInt32LE(bytes.length - 41, 42)
  body.copy(bytes, 46)
  return bytes
}

function rawBlock(payload) {
  const data = Buffer.alloc(8 + payload.length)
  data.writeUInt32LE(4 + payload.length)
  data.writeInt32LE(-payload.length, 4)
  payload.copy(data, 8)
  return data
}

test('indexed primary surface, BGRA, chroma key and row alignment', () => {
  const info = Buffer.alloc(16)
  info.fill(8, 0, 4)
  info.writeUInt32LE(2, 4)
  info.writeUInt32LE(2, 8)
  info.writeUInt32LE(4, 12)
  const palette = Buffer.alloc(1024)
  palette.set([255, 0, 255, 255, 15, 30, 75, 127])
  const pixels = Buffer.of(0, 1, 99, 99, 1, 0, 99, 99)
  const bytes = image(34, Buffer.concat([info, rawBlock(palette), rawBlock(pixels)]))
  const result = decodeAim(bytes)
  assert.deepEqual([result.width, result.height], [2, 2])
  assert.deepEqual([...result.data], [255, 0, 255, 0, 75, 30, 15, 127, 75, 30, 15, 127, 255, 0, 255, 0])
  const corrupted = Buffer.from(bytes)
  corrupted.writeUInt32LE(0xffffffff, 62)
  assert.throws(() => decodeAim(corrupted), /размер блока/)
})

test('raw RGB overview uses BGR storage and top-down rows', () => {
  const info = Buffer.alloc(13)
  info[0] = 2
  info.writeUInt32LE(1, 1)
  info.writeUInt32LE(2, 5)
  info.writeUInt32LE(4, 9)
  const bytes = image(22, Buffer.concat([info, Buffer.of(2, 5, 23, 0, 1, 3, 6, 0)]))
  assert.deepEqual([...decodeAim(bytes).data], [23, 5, 2, 255, 6, 3, 1, 255])
  assert.equal(aimJpeg(bytes), null)
})

test('ship texture block uses explicit alpha for each 4×4 pixel and four colors', () => {
  const header = Buffer.alloc(13)
  header[0] = 1
  header.writeUInt32LE(4, 1)
  header.writeUInt32LE(4, 5)
  header.writeUInt32LE(16, 9)
  const block = Buffer.alloc(16)
  block[0] = 0xf7
  block.writeUInt16LE(0xf800, 8)
  block.writeUInt16LE(0x001f, 10)
  block[12] = 0xe4
  const decoded = decodeAim(image(26, Buffer.concat([header, rawBlock(block)])))
  assert.deepEqual([...decoded.data.slice(0, 16)], [255, 0, 0, 119, 0, 0, 255, 255, 170, 0, 85, 0, 85, 0, 170, 0])
  const png = encodePng(decoded)
  assert.equal(png.toString('hex', 0, 8), '89504e470d0a1a0a')
  const pos = png.indexOf('IDAT')
  const rows = inflateSync(png.subarray(pos + 4, pos + 4 + png.readUInt32BE(pos - 4)))
  for (let y = 0; y < 4; y++) {
    assert.equal(rows[y * 17], 0)
    assert.deepEqual([...rows.subarray(1 + y * 17, 17 + y * 17)], [...decoded.data.slice(y * 16, y * 16 + 16)])
  }
})
