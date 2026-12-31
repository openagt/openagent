import { stat } from 'node:fs/promises'
import { basename, dirname, extname, resolve } from 'node:path'
import { errorMessage } from '@openagt/git'
import { UsageError } from '@openagt/command'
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

/** A picture as `--attach` names it, `<file>` or `<file>#<alt text>`: the `#` after its extension, as a folder's name may have one (`c#/shot.png`). */
const NAMED = new RegExp(`^(.*?(?:${Object.keys(PICTURES).join('|').replaceAll('.', '\\.')}))(?:#(.*))?$`, 'is')

/** The largest picture GitHub takes. */
const MAX_BYTES = 10 * 1024 * 1024

/** A picture to attach: its file as it was said, its content type, and its alt text. */
export interface Picture {
  file: string
  type: string
  alt: string
}

/** A picture a text shows, `![alt](<address>)`; or code, matched first, where GitHub shows none. */
const SHOWN = /```[\s\S]*?```|`[^`\n]+`|(!\[[^\]]*\]\()([^()\s]*)\)/g

/**
 * The picture the text shows at `address`: the one of that path, else, for a file name alone, the
 * one of that name wherever its file is: `./shot.png` is `--attach /tmp/shot.png` (#3329).
 */
function shownAt(cwd: string, address: string, pictures: Picture[]): Picture | undefined {
  const samePath = pictures.find(({ file }) => resolve(cwd, file) === resolve(cwd, address))
  if (samePath !== undefined || dirname(address) !== '.') return samePath
  const sameName = pictures.filter(({ file }) => basename(file) === basename(address))
  return sameName.length === 1 ? sameName[0] : undefined
}

/**
 * The pictures `said` names, each `<file>` or `<file>#<alt text>`, from `cwd`, for the comment
 * `body`. A usage error, before anything is sent, for one GitHub would not take, and for one
 * `body` shows that is neither attached nor on the web: GitHub would show a broken picture.
 */
export async function picturesOf(cwd: string, said: string[], body: string): Promise<Picture[]> {
  const pictures = await Promise.all(
    said.map(async each => {
      const [, file, alt = ''] = NAMED.exec(each) ?? []
      if (file === undefined) throw new UsageError(`--attach takes a picture (${Object.keys(PICTURES).join(', ')}), not "${each}"`)
      const found = await stat(resolve(cwd, file)).catch(() => undefined)
      if (!found?.isFile()) throw new UsageError(`--attach: no file "${file}"`)
      if (found.size === 0) throw new UsageError(`--attach: "${file}" is empty`)
      if (found.size > MAX_BYTES) throw new UsageError(`--attach: "${file}" is over 10 MB, the most GitHub takes`)
      return { file, type: PICTURES[extname(file).toLowerCase()]!, alt: alt.trim() || basename(file, extname(file)) }
    }),
  )
  for (const [shown, , address] of body.matchAll(SHOWN)) {
    if (address === undefined || /^https?:\/\//i.test(address) || shownAt(cwd, address, pictures)) continue
    throw new UsageError(`the text shows "${shown}", which GitHub would show broken: give its file with --attach, by the same path, or a web address`)
  }
  return pictures
}

/**
 * `body` with `pictures`, once GitHub has them: each where the text shows it
 * (`![alt](./shot.png)`), else at the end. Throws when GitHub does not take one.
 */
export async function withPictures(cwd: string, body: string, pictures: Picture[], gh: GhRunner): Promise<string> {
  if (pictures.length === 0) return body
  const repository = (await gh(['api', 'repos/{owner}/{repo}', '--jq', '.id'], cwd)).trim()
  const urls = new Map<Picture, string>()
  for (const picture of pictures) urls.set(picture, await upload(cwd, picture, repository, gh))
  const shown = new Set<Picture>()
  const text = body.replace(SHOWN, (whole, before: string | undefined, address: string | undefined) => {
    const picture = address !== undefined ? shownAt(cwd, address, pictures) : undefined
    if (picture === undefined) return whole
    shown.add(picture)
    return `${before}${urls.get(picture)})`
  })
  const rest = pictures.filter(picture => !shown.has(picture))
  return [rest.length > 0 ? text.trimEnd() : text, ...rest.map(picture => `![${picture.alt.replace(/[\\[\]]/g, '\\$&').replace(/\s+/g, ' ')}](${urls.get(picture)})`)].join('\n\n')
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
