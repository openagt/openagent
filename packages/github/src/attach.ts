import { stat } from 'node:fs/promises'
import { basename, extname, normalize, resolve } from 'node:path'
import { errorMessage } from '@openagt/git-branches'
import { UsageError } from '@openagt/hooks/command'
import type { GhRunner } from './gh.js'

/**
 * Pictures in a comment (`github comment --attach`, #3092). GitHub keeps them itself, as it keeps
 * one dragged into a comment. They are sent to the address `gh`'s own `--attach` sends them to,
 * which GitHub does not document: `gh` attaches to a new comment of an issue or a pull request
 * only, never to a reply to a line comment, a discussion's comment, or a given comment's edit.
 */

/** The pictures GitHub shows in a comment, by their file's extension. */
const PICTURES: Record<string, string> = {
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.gif': 'image/gif',
  '.webp': 'image/webp',
  '.svg': 'image/svg+xml',
}

/** The largest picture GitHub takes. */
const MAX_BYTES = 10 * 1024 * 1024

/** A picture to attach: its file as it was said, its content type, and its alt text. */
export interface Picture {
  file: string
  type: string
  alt: string
}

/** The pictures `said` names, each `<file>` or `<file>#<alt text>`, from `cwd`; a usage error for one GitHub would not take, before anything is sent. */
export async function picturesOf(cwd: string, said: string[]): Promise<Picture[]> {
  return Promise.all(
    said.map(async each => {
      const [, file, alt] = /^([^#]*)#?(.*)$/s.exec(each)!
      const type = PICTURES[extname(file!).toLowerCase()]
      if (type === undefined) throw new UsageError(`--attach takes a picture (${Object.keys(PICTURES).join(', ')}), not "${file}"`)
      const found = await stat(resolve(cwd, file!)).catch(() => undefined)
      if (!found?.isFile()) throw new UsageError(`--attach: no file "${file}"`)
      if (found.size === 0) throw new UsageError(`--attach: "${file}" is empty`)
      if (found.size > MAX_BYTES) throw new UsageError(`--attach: "${file}" is over 10 MB, the most GitHub takes`)
      return { file: file!, type, alt: alt!.trim() || basename(file!, extname(file!)) }
    }),
  )
}

/**
 * `body` with `pictures`, once GitHub has them: in place of the file where the text shows it
 * (`![alt](./shot.png)`), else at the end. Throws when GitHub does not take one.
 */
export async function withPictures(cwd: string, body: string, pictures: Picture[], gh: GhRunner): Promise<string> {
  if (pictures.length === 0) return body
  const repository = (await gh(['api', 'repos/{owner}/{repo}', '--jq', '.id'], cwd)).trim()
  let text = body
  for (const picture of pictures) {
    const url = await upload(cwd, picture, repository, gh)
    let shown = false
    text = text.replace(/(!\[[^\]]*\]\()([^()\s]+)\)/g, (whole, before: string, path: string) => {
      if (normalize(path) !== normalize(picture.file)) return whole
      shown = true
      return `${before}${url})`
    })
    if (!shown) text = `${text.trimEnd()}\n\n![${picture.alt.replace(/[\\[\]]/g, '\\$&').replace(/\s+/g, ' ')}](${url})`
  }
  return text
}

/** Send `picture` to GitHub, for the repository of GitHub's id `repository`: its address there. */
async function upload(cwd: string, picture: Picture, repository: string, gh: GhRunner): Promise<string> {
  const query = new URLSearchParams({ name: basename(picture.file), content_type: picture.type, repository_id: repository })
  try {
    const url = (await gh(['api', `https://uploads.github.com/user-attachments/assets?${query}`, '-H', 'Content-Type: application/octet-stream', '--input', resolve(cwd, picture.file), '--jq', '.url'], cwd)).trim()
    if (!url.startsWith('https://')) throw new Error('GitHub answered no address')
    return url
  } catch (err) {
    const said = errorMessage(err)
    // GitHub answers 404, not 403, to an account that cannot write to the repository.
    throw new Error(`"${picture.file}" could not be attached: ${/\bHTTP 404\b/.test(said) ? 'attaching takes write access to the repository' : said}`)
  }
}
