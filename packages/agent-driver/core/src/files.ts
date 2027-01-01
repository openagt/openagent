import { createHash } from 'node:crypto'
import { createWriteStream } from 'node:fs'
import { chmod, mkdir, rename, rm, stat } from 'node:fs/promises'
import { dirname, extname, join } from 'node:path'
import type { Readable } from 'node:stream'
import { pipeline } from 'node:stream/promises'
import { configFile } from './private-files.js'
import { FILE_MAX_BYTES, FILE_MAX_SIZE, FILES_PER_MESSAGE } from './file-bounds.js'

// The files a person's messages go with, of any kind (a PDF, a Zip), kept on this computer only, as
// the images are (`images.ts`): one folder of the user's, `$XDG_CONFIG_HOME/openagent-files` or
// `~/.openagent-files`, readable by that user only. Not in a session's checkout, which its work is
// pushed from. A file is kept under its content's hash, a folder, and its own name in it:
// `<sha256>/<name>`, which is the name a message, a session's record and every hop between name it by.
// The agent is told each one's path after the prompt, and reads it, copies it or unpacks it there.

const NAME = /^[0-9a-f]{64}\/[^/\\\u0000-\u001f\u007f]{1,200}$/

/** The most bytes a kept file's name is: a disk takes 255, and one letter is up to four of them. */
const NAME_MAX_BYTES = 200

/** The folder the files are kept in, for the user `env` is. */
export function filesDir(env: NodeJS.ProcessEnv = process.env): string {
  return configFile('openagent-files', env)
}

/** Whether `name` is one the store gives a file: its hash, a slash and a file's name; no path, `..` least of all. */
export function isFileName(name: unknown): name is string {
  return typeof name === 'string' && NAME.test(name) && !['.', '..'].includes(name.slice(65))
}

/** The file `name` names, as the person called it: past its hash. */
export function fileNameOf(name: string): string {
  return name.slice(name.indexOf('/') + 1)
}

/** The path the file `name` is kept at. Throws for anything that is not a file's name. */
export function keptFilePath(name: string, env: NodeJS.ProcessEnv = process.env): string {
  if (!isFileName(name)) throw new Error(`not a file's name: ${JSON.stringify(name)}`)
  return join(filesDir(env), ...name.split('/'))
}

/** Whether the file `name` is kept on this computer. */
export async function hasFile(name: string, env: NodeJS.ProcessEnv = process.env): Promise<boolean> {
  if (!isFileName(name)) return false
  return stat(keptFilePath(name, env)).then(found => found.isFile(), () => false)
}

/**
 * The name a file the person called `given` is kept under: its last part, with no character a
 * path or a terminal reads as more than a letter, cut to {@link NAME_MAX_BYTES}, its ending kept;
 * "file" for one that is none of that.
 */
export function keptName(given: string): string {
  const last = given.split(/[/\\]/).pop() ?? ''
  const clean = last.replace(/[\u0000-\u001f\u007f]/g, '').trim()
  if (clean === '' || clean === '.' || clean === '..') return 'file'
  const ending = Buffer.byteLength(extname(clean)) <= 20 ? extname(clean) : ''
  let stem = ''
  for (const letter of clean.slice(0, clean.length - ending.length)) {
    if (Buffer.byteLength(stem + letter + ending) > NAME_MAX_BYTES) break
    stem += letter
  }
  return stem + ending
}

/**
 * Keep the file `given` (its name as the person had it), its bytes as `bytes` streams them, and
 * answer the name it is kept under: the same name for the same file, kept once. Refused, with why,
 * past {@link FILE_MAX_BYTES} or when empty.
 */
export async function keepFile(given: string, bytes: Readable, env: NodeJS.ProcessEnv = process.env): Promise<{ ok: true; name: string } | { ok: false; error: string }> {
  const dir = filesDir(env)
  await mkdir(dir, { recursive: true, mode: 0o700 })
  await chmod(dir, 0o700)
  // Written whole to a file of its own, hashed as it comes, then moved into place: a reader never sees half of it.
  const next = join(dir, `.${process.pid}.${Date.now()}.${Math.random().toString(36).slice(2)}.new`)
  const hash = createHash('sha256')
  let size = 0
  try {
    await pipeline(
      bytes,
      async function* (chunks: AsyncIterable<Buffer>) {
        for await (const chunk of chunks) {
          size += chunk.length
          if (size > FILE_MAX_BYTES) throw new TooLarge()
          hash.update(chunk)
          yield chunk
        }
      },
      createWriteStream(next, { mode: 0o600 }),
    )
    if (size === 0) {
      await rm(next, { force: true })
      return { ok: false, error: 'The file is empty' }
    }
    const name = `${hash.digest('hex')}/${keptName(given)}`
    const file = keptFilePath(name, env)
    if (await hasFile(name, env)) await rm(next, { force: true })
    else {
      await mkdir(dirname(file), { recursive: true, mode: 0o700 })
      await rename(next, file)
    }
    return { ok: true, name }
  } catch (err) {
    await rm(next, { force: true })
    if (err instanceof TooLarge) return { ok: false, error: `The file is larger than ${FILE_MAX_SIZE}` }
    throw err
  }
}

class TooLarge extends Error {}

/**
 * Why the files a message or a Start names cannot go with it, in words for the person: more than
 * one message goes with, a name that is no file's, or one no longer kept on this computer. None
 * when they can.
 */
export async function refusedFiles(files: unknown, env: NodeJS.ProcessEnv = process.env): Promise<string | undefined> {
  if (files === undefined) return undefined
  if (!Array.isArray(files) || files.length > FILES_PER_MESSAGE || !files.every(isFileName)) return 'Files are named by the names the dashboard kept them under.'
  if (!(await Promise.all(files.map(name => hasFile(name, env)))).every(Boolean)) return 'A file is no longer on this computer. Remove it and add it again.'
  return undefined
}

/** What the agent is told of the files a message goes with, after the message: where each is kept. None for none. */
export function filesPart(files: readonly string[] | undefined, env: NodeJS.ProcessEnv = process.env): string | undefined {
  if (files === undefined || files.length === 0) return undefined
  const paths = files.map(name => `- ${keptFilePath(name, env)}`)
  return [`${files.length === 1 ? 'The file' : 'The files'} this message goes with, kept on this computer outside your working folder (copy one in only if the work needs it there):`, ...paths].join('\n')
}
