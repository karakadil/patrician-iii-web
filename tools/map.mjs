import { openAsBlob } from 'node:fs'
import { readFile } from 'node:fs/promises'
import { pathToFileURL } from 'node:url'
import { aimJpeg, decodeAim } from '../assets/aim.mjs'
import { readCprIndex } from '../assets/cpr.mjs'
import { readMap, readPorts, readTile, readTown } from '../assets/maps.mjs'

/** Trace a GMF's city layout IDs all the way through the game's active tile
 * manifest and atlas crops. Only retain dimensions of decoded atlases. */
export async function verifyMap(archive, mapBytes) {
  const paths = new Map((await readCprIndex(archive)).map(e => [e.path.toLowerCase(), e]))
  async function read(path) {
    const entry = paths.get(path.toLowerCase())
    if (!entry) throw new Error(`В архиве отсутствует ${path}`)
    return new Uint8Array(await archive.slice(entry.offset, entry.offset + entry.size).arrayBuffer())
  }
  const map = readMap(mapBytes ?? await read('maps/standard24.gmf'))
  const ports = readPorts(await read('scripts/stadtdaten.ini'))
  const fileList = new TextDecoder('windows-1252').decode(await read('iso/let/files.lst'))
  const tiles = new Set()
  const atlases = new Map()
  for (const file of fileList.split('\0').filter(Boolean)) {
    const tile = readTile(await read('iso/let/' + file))
    if (!tile.id || tiles.has(tile.id)) throw new Error(`Повторный или нулевой ID ${tile.id} в ${file}`)
    if (!atlases.has(tile.path)) {
      const { width, height } = decodeAim(await read(tile.path))
      atlases.set(tile.path, { width, height })
    }
    const atlas = atlases.get(tile.path)
    if (!tile.w || !tile.h || tile.sx + tile.w > atlas.width || tile.sy + tile.h > atlas.height) {
      throw new Error(`${file}: область спрайта выходит за границы ${tile.path}`)
    }
    tiles.add(tile.id)
  }
  const cities = []
  const used = new Set()
  for (const city of map) {
    const path = `iso/towns/${city.layout}.town`
    const town = readTown(await read(path))
    const counts = town.layers.map(layer => {
      let count = 0
      for (const cell of layer) {
        const id = cell & 65535
        if (!id) continue
        if (!tiles.has(id)) throw new Error(`${path}: отсутствует тайл ${id}`)
        used.add(id)
        count++
      }
      return count
    })
    const port = ports.get(city.id)
    if (!port) throw new Error(`В StadtDaten.ini отсутствует Stadt${city.id}`)
    const approach = [Number(port.anfahrtxpos), Number(port.anfahrtypos)]
    if (!approach.every(Number.isFinite)) throw new Error(`${city.name}: отсутствуют координаты порта`)
    const overviewImage = await read(`iso/towns/${city.layout}.aim`)
    let overview
    if (aimJpeg(overviewImage)) {
      const v = new DataView(overviewImage.buffer, overviewImage.byteOffset, overviewImage.byteLength)
      overview = [v.getUint32(52, true), v.getUint32(56, true)]
    } else {
      const { width, height } = decodeAim(overviewImage)
      overview = [width, height]
    }
    cities.push({ ...city, width: town.width, height: town.height, groundCells: counts[0], objectCells: counts[1], approach, overview })
  }
  return { activeTiles: tiles.size, atlases: atlases.size, usedTiles: used.size, cities }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    const [archive, gmf] = process.argv.slice(2)
    if (!archive || process.argv.length > 4) throw new Error('node tools/map.mjs <archive.cpr> [local-map.gmf]')
    const report = await verifyMap(await openAsBlob(archive), gmf ? await readFile(gmf) : undefined)
    console.log(JSON.stringify(report, null, 2))
  } catch (error) {
    console.error(error.message)
    process.exitCode = 1
  }
}
