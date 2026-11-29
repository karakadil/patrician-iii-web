import assert from 'node:assert/strict'
import test from 'node:test'
import { openAsBlob } from 'node:fs'
import { readFile } from 'node:fs/promises'
import { aimJpeg, decodeAim } from '../assets/aim.mjs'
import { decodeTga } from '../assets/tga.mjs'
import { readCprIndex } from '../assets/cpr.mjs'
import { verifyMap } from '../tools/map.mjs'

test('Standard24.gmf resolves city layouts, every used tile and every active atlas crop', {
  skip: !process.env.P3_CPR
}, async () => {
  const { cities, activeTiles, atlases, usedTiles } = await verifyMap(await openAsBlob(process.env.P3_CPR))
  assert.equal(cities.length, 24)
  assert.equal(activeTiles, 923)
  assert.equal(atlases, 427)
  assert.equal(usedTiles, 606)
  for (const city of cities) {
    assert.deepEqual([city.width, city.height, city.groundCells], [128, 226, 28928])
    assert.ok(city.objectCells > 0 && city.objectCells < city.groundCells)
    assert.deepEqual(city.overview, [Math.floor(city.width * 34 / 16), Math.floor(city.height * 11 / 16)])
  }
  assert.deepEqual(cities[0], {
    id: 0, name: 'Edinburgh', layout: 19, width: 128, height: 226,
    groundCells: 28928, objectCells: 2041, approach: [115, 715], overview: [272, 155]
  })
})

// For the English GOG archive identified in research/cpr.md.
test('English game corpus: every AIM and twenty independent TGA references', {
  skip: !process.env.P3_CPR
}, async () => {
  const blob = await openAsBlob(process.env.P3_CPR)
  const entries = await readCprIndex(blob)
  assert.equal(entries.length, 6485)
  const paths = new Map(entries.map(e => [e.path.toLowerCase(), e]))
  async function bytes(e) {
    return new Uint8Array(await blob.slice(e.offset, e.offset + e.size).arrayBuffer())
  }
  const wasm = await readFile(new URL('../tools/aim-jpeg.wasm', import.meta.url))
  const total = {}
  let compared = 0
  let tgaCount = 0
  for (const [path, e] of paths) {
    if (path.endsWith('.tga')) {
      decodeTga(await bytes(e))
      tgaCount++
    }
    if (!path.endsWith('.aim')) continue
    const image = await bytes(e)
    const kind = image[41]
    total[kind] = (total[kind] || 0) + 1
    if (aimJpeg(image)) {
      const { instance } = await WebAssembly.instantiate(wasm)
      const { memory, allocate, decode } = instance.exports
      const ptr = allocate(image.length)
      new Uint8Array(memory.buffer, ptr, image.length).set(image)
      assert.ok(decode(ptr, image.length), path)
      continue
    }
    const actual = decodeAim(image)
    if (!/^iso\/towns\/(?:\d|1\d)\.aim$/.test(path)) continue
    const ref = decodeTga(await bytes(paths.get(path.replace('.aim', '.tga'))))
    assert.equal(actual.width, ref.width, path)
    assert.equal(actual.height, ref.height, path)
    for (let i = 3; i < ref.data.length; i += 4) ref.data[i] = 255
    assert.deepEqual(actual.data, ref.data, path)
    compared++
  }
  assert.equal(compared, 20)
  assert.equal(tgaCount, 318)
  assert.deepEqual(total, { 22: 305, 26: 32, 30: 5, 33: 79, 34: 2988 })
})
