import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { errorMessage } from '@openagt/git-branches'
import type { GhRunner } from '@openagt/github'
import { pickedOption, type Board, type Design } from './design.js'

// What a built design says in the body of the pull request that built it: a link to the design on
// the dashboard, for the team, and a picture of the board picked, which GitHub keeps itself, as an
// image dragged into the body is (gh's `--attach`): nothing goes in the repository. When the
// picture cannot be made or sent, the body keeps the link and says so.

/** A board's picture: a PNG of its page at its size. */
export type PictureOf = (board: Board) => Promise<Buffer>

/** What became of the pull request's body. */
export type RequestNote =
  | { edited: true; picture: 'attached' | 'none' }
  | { edited: true; picture: 'missing'; error: string }
  | { edited: false; error: string }

/** The marks around the design's part of a body: a second `built` replaces it. */
const START = '<!-- openagent:design -->'
const END = '<!-- /openagent:design -->'

/** The design's part of a body: a link to it (its title alone out of a project), what was picked, then `picture`, a line of its own. */
export function designSection(design: Design, link: string | undefined, picture: string | undefined): string {
  const option = pickedOption(design)
  const title = link === undefined ? design.title : `[${design.title}](${link})`
  return [START, `**Design:** ${title}${option ? ` · picked ${option.title}` : ''}`, ...(picture !== undefined ? ['', picture] : []), END].join('\n')
}

/** `body` with `section` in place of the design's part it has, else after it. */
export function withSection(body: string, section: string): string {
  const start = body.indexOf(START)
  const end = body.indexOf(END)
  if (start !== -1 && end > start) return `${body.slice(0, start)}${section}${body.slice(end + END.length)}`
  return body.trim() === '' ? section : `${body.trimEnd()}\n\n${section}`
}

/** Write the design's part into the body of pull request `pr`, with a picture of the board picked when there is one. */
export async function describeInRequest({ pr, design, link, gh, picture }: { pr: string; design: Design; link: string | undefined; gh: () => Promise<GhRunner>; picture: PictureOf }): Promise<RequestNote> {
  let run: GhRunner
  let body: string
  try {
    run = await gh()
    body = (await run(['pr', 'view', pr, '--json', 'body', '--jq', '.body'], tmpdir())).replace(/\n$/, '')
  } catch (err) {
    return { edited: false, error: errorMessage(err) }
  }
  const edit = async (section: string, attach: string[] = [], cwd = tmpdir()) => {
    await run(['pr', 'edit', pr, '--body', withSection(body, section), ...attach.flatMap(file => ['--attach', file])], cwd)
  }
  const option = pickedOption(design)
  const board = design.boards.find(each => each.file === option?.board)
  let missing: string | undefined
  if (board) {
    const dir = await mkdtemp(join(tmpdir(), 'designs-picture-'))
    try {
      const file = `${option!.id.replace(/\.html$/, '')}.png`
      await writeFile(join(dir, file), await picture(board))
      // gh uploads the file and writes its address in place of the reference to it.
      await edit(designSection(design, link, `![${option!.title}](./${file})`), [`./${file}#${option!.title.replace(/#/g, '')}`], dir)
      return { edited: true, picture: 'attached' }
    } catch (err) {
      missing = errorMessage(err)
    } finally {
      await rm(dir, { recursive: true, force: true })
    }
  }
  try {
    await edit(designSection(design, link, missing === undefined ? undefined : `_The picture of ${option!.title} is missing: it could not be attached._`))
  } catch (err) {
    return { edited: false, error: errorMessage(err) }
  }
  return missing === undefined ? { edited: true, picture: 'none' } : { edited: true, picture: 'missing', error: missing }
}
