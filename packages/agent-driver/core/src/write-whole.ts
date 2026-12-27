import { randomBytes } from 'node:crypto'
import { mkdir, rename, rm, writeFile } from 'node:fs/promises'
import { basename, dirname, join } from 'node:path'

/**
 * Write one file whole, its folders made: written aside in its directory, then moved over the old
 * one, so a read in between finds the old text or the new one, never half of it. A write that fails
 * leaves the old file as it was and nothing beside it.
 */
export async function writeFileWhole(path: string, content: string): Promise<void> {
  await mkdir(dirname(path), { recursive: true })
  const aside = join(dirname(path), `.${basename(path)}.${process.pid}-${randomBytes(4).toString('hex')}.new`)
  try {
    await writeFile(aside, content, 'utf8')
    await rename(aside, path)
  } catch (err) {
    await rm(aside, { force: true }).catch(() => {})
    throw err
  }
}
