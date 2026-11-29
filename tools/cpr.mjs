import { openAsBlob } from 'node:fs'
import { open, mkdir, rmdir, unlink } from 'node:fs/promises'
import { join } from 'node:path'
import { pipeline } from 'node:stream/promises'
import { readCprIndex } from '../assets/cpr.mjs'

const usage = [
  'node tools/cpr.mjs list <archive.cpr> [substring]',
  'node tools/cpr.mjs get <archive.cpr> <entry/path> <new-file>',
  'node tools/cpr.mjs unpack <archive.cpr> <new-directory>'
].join('\n')

function components(path) {
  const parts = path.split('/')
  for (const part of parts) {
    if (!part || /[. ]$/u.test(part) || /[\u0000-\u001f<>:"|?*]/u.test(part)
        || /^(?:con|prn|aux|nul|conin\$|conout\$|(?:com|lpt)[1-9¹²³])(?:\.|$)/iu.test(part)) {
      throw new Error(`Недопустимый путь в архиве: ${path}`)
    }
  }
  return parts
}

async function extract(archive, entry, output) {
  const target = await open(output, 'wx')
  try {
    await pipeline(archive.slice(entry.offset, entry.offset + entry.size).stream(), target.createWriteStream())
  } catch (error) {
    await target.close()
    await unlink(output)
    throw error
  }
  await target.close()
}

async function unpack(archive, entries, destination) {
  // A newly created tree cannot contain stale symlinks from earlier exports.
  const paths = entries.map(entry => join(destination, ...components(entry.path)))
  if (new Set(paths.map(path => path.toLowerCase())).size !== paths.length) {
    throw new Error('Имена файлов в архиве совпадают')
  }
  await mkdir(destination)
  const createdFiles = []
  const directories = new Set([destination])
  try {
    for (const [index, entry] of entries.entries()) {
      let parent = destination
      for (const part of entry.path.split('/').slice(0, -1)) {
        parent = join(parent, part)
        if (directories.has(parent)) continue
        await mkdir(parent)
        directories.add(parent)
      }
      await extract(archive, entry, paths[index])
      createdFiles.push(paths[index])
    }
  } catch (error) {
    for (const file of createdFiles.reverse()) await unlink(file)
    for (const dir of [...directories].reverse()) await rmdir(dir)
    throw error
  }
}

async function run([command, source, ...args]) {
  if (!source || !['list', 'get', 'unpack'].includes(command)) throw new Error(usage)
  const archive = await openAsBlob(source)
  const entries = await readCprIndex(archive)
  if (command === 'list' && args.length <= 1) {
    const query = (args[0] ?? '').toLowerCase()
    for (const entry of entries) {
      if (entry.path.toLowerCase().includes(query)) console.log(`${entry.size}\t${entry.path}`)
    }
  } else if (command === 'get' && args.length === 2) {
    const requested = args[0].replaceAll('\\', '/').toLowerCase()
    const matches = entries.filter(entry => entry.path.toLowerCase() === requested)
    if (matches.length !== 1) throw new Error(`Совпадений для ${requested}: ${matches.length}`)
    await extract(archive, matches[0], args[1])
  } else if (command === 'unpack' && args.length === 1) {
    await unpack(archive, entries, args[0])
    console.log(`Извлечено файлов: ${entries.length}`)
  } else {
    throw new Error(usage)
  }
}

run(process.argv.slice(2)).catch(error => {
  console.error(error.message)
  process.exitCode = 1
})
