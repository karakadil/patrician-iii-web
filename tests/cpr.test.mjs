import assert from 'node:assert/strict'
import test from 'node:test'
import { execFileSync } from 'node:child_process'
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { readCprIndex } from '../assets/cpr.mjs'

function testArchive(names = ['gfx\\bild.bmp', 'locale\\grüße.txt']) {
  const prefix = Buffer.alloc(32)
  prefix.write('ASCARON_ARCHIVE V0.9')
  const blocks = [prefix]
  let base = prefix.length
  for (const [index, name] of names.entries()) {
    const reserved = 80
    const block = Buffer.alloc(reserved + 3)
    block.writeUInt32LE(reserved)
    block.writeUInt32LE(16 + 12 + name.length + 1, 4)
    block.writeUInt32LE(1, 8)
    block.writeUInt32LE(3, 12)
    block.writeUInt32LE(base + reserved, 16)
    block.writeUInt32LE(3, 20)
    block.writeUInt32LE(1, 24)
    block.write(name, 28, 'latin1')
    block.fill(index + 1, reserved)
    blocks.push(block)
    base += block.length
  }
  return Buffer.concat(blocks)
}

test('reads chained directories, absolute payload ranges and high-byte names', async () => {
  const blob = new Blob([testArchive()])
  const entries = await readCprIndex(blob)
  assert.deepEqual(entries, [
    { path: 'gfx/bild.bmp', offset: 112, size: 3, flags: 1 },
    { path: 'locale/grüße.txt', offset: 195, size: 3, flags: 1 }
  ])
  assert.deepEqual(new Uint8Array(await blob.slice(195, 198).arrayBuffer()), Uint8Array.of(2, 2, 2))
})

test('rejects bad signatures, directory jumps and invalid entry boundaries', async () => {
  for (const [offset, wrong] of [[0, 0], [32, 0], [36, 4096], [40, 3], [44, 200], [48, 0], [52, 4]]) {
    const data = testArchive()
    data.writeUInt32LE(wrong, offset)
    await assert.rejects(readCprIndex(new Blob([data])), /CPR/)
  }
  await assert.rejects(readCprIndex(new Blob([testArchive().subarray(0, 34)])), /CPR/)
})

test('CLI extracts exact bytes and rejects unsafe names and existing destinations', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'cpr-test-'))
  const src = join(dir, 'test.cpr')
  const out = join(dir, 'new')
  const cmd = (...args) => execFileSync(process.execPath,
    [fileURLToPath(new URL('../tools/cpr.mjs', import.meta.url)), ...args], { stdio: 'pipe' })
  try {
    await writeFile(src, testArchive())
    assert.match(cmd('list', src, 'locale').toString(), /grüße.txt/)
    cmd('unpack', src, out)
    assert.deepEqual(await readFile(join(out, 'gfx', 'bild.bmp')), Buffer.of(1, 1, 1))
    assert.deepEqual(await readFile(join(out, 'locale', 'grüße.txt')), Buffer.of(2, 2, 2))
    assert.throws(() => cmd('unpack', src, out), /EEXIST/)
    cmd('get', src, 'GFX/BILD.BMP', join(dir, 'single'))
    assert.throws(() => cmd('get', src, 'gfx/bild.bmp', join(dir, 'single')), /EEXIST/)
    await writeFile(src, testArchive(['..\\escape']))
    assert.throws(() => cmd('unpack', src, join(dir, 'unsafe')), /Недопустимый путь/)
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
})
