// Ascaron Archive V0.9. Integer fields are unsigned little-endian.
const signature = new TextEncoder().encode('ASCARON_ARCHIVE V0.9')
const headerSize = 16
const maxDirectorySize = 16 * 1024 * 1024
const maxEntries = 1_000_000

function invalid(reason, position) {
  throw new Error(`CPR V0.9, позиция ${position}: ${reason}`)
}

async function read(blob, start, length) {
  const bytes = new Uint8Array(await blob.slice(start, start + length).arrayBuffer())
  if (bytes.length !== length) invalid('неполные данные', start)
  return bytes
}

// Preserve the single-byte names exactly, including bytes 0x80..0x9f that
// a browser TextDecoder('iso-8859-1') would map through Windows-1252.
function readName(bytes) {
  let path = ''
  for (const value of bytes) path += value === 92 ? '/' : String.fromCharCode(value)
  return path
}

/** Read only directory pages of a browser File/Blob, leaving payloads on disk. */
export async function readCprIndex(blob) {
  const prefix = await read(blob, 0, 32)
  if (!signature.every((byte, index) => byte === prefix[index])) invalid('неизвестная сигнатура', 0)

  const entries = []
  let page = 32
  if (page === blob.size) invalid('отсутствует каталог', page)
  while (page < blob.size) {
    const header = new DataView((await read(blob, page, headerSize)).buffer)
    const reserved = header.getUint32(0, true)
    const used = header.getUint32(4, true)
    const count = header.getUint32(8, true)
    const next = page + reserved + header.getUint32(12, true)
    if (used < headerSize || used > reserved || used > maxDirectorySize || next > blob.size) {
      invalid('размер блока каталога выходит за допустимые границы', page)
    }
    if (count * 14 > used - headerSize || entries.length + count > maxEntries) {
      invalid('недопустимое число файлов', page)
    }
    const bytes = await read(blob, page + headerSize, used - headerSize)
    const fields = new DataView(bytes.buffer)
    let cursor = 0
    for (let index = 0; index < count; index++) {
      const position = page + headerSize + cursor
      if (cursor + 13 > bytes.length) invalid('обрезанная запись', position)
      const offset = fields.getUint32(cursor, true)
      const size = fields.getUint32(cursor + 4, true)
      const flags = fields.getUint32(cursor + 8, true)
      if (offset < page + reserved || offset + size > next) invalid('ресурс вне блока данных', position)
      const nameStart = cursor + 12
      const nameEnd = bytes.indexOf(0, nameStart)
      if (nameEnd <= nameStart || nameEnd - nameStart > 32767) invalid('повреждённое имя файла', position)
      const path = readName(bytes.subarray(nameStart, nameEnd))
      entries.push({ path, offset, size, flags })
      cursor = nameEnd + 1
    }
    if (bytes.subarray(cursor).some(value => value !== 0)) invalid('лишние данные в каталоге', page)
    page = next
  }
  return entries
}
