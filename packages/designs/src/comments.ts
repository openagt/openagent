import { randomBytes } from 'node:crypto'
import { readFile } from 'node:fs/promises'
import { DesignError } from './design.js'
import { designPath } from './read.js'
import type { Comment } from './thread.js'
import { writeDesignFile } from './write.js'

// A design's comments, beside its boards in the project's data (`comments.json`), and the pictures
// its asks were sent with (`comments/<id>.png`): what they are is `thread.ts`'s.

/** The file of a design's folder its comments are in. */
export const COMMENTS_FILE = 'comments.json'

/** A new comment's id: when it was made, and a few letters. */
export function commentId(now: Date = new Date()): string {
  return `c${now.getTime().toString(36)}${randomBytes(2).toString('hex')}`
}

/** A design's comments, the oldest first; none when there are none. */
export async function readComments(data: string, folder: string): Promise<Comment[]> {
  const json = await readFile(designPath(data, folder, COMMENTS_FILE), 'utf8').catch(() => undefined)
  if (json === undefined) return []
  try {
    const value = JSON.parse(json) as unknown
    return Array.isArray(value) ? (value as Comment[]) : []
  } catch {
    return []
  }
}

/** Write a design's comments whole. */
export function writeComments(data: string, folder: string, comments: readonly Comment[]): Promise<void> {
  return writeDesignFile(data, folder, COMMENTS_FILE, `${JSON.stringify(comments, null, 2)}\n`)
}

/** Change one comment of a design, by `change`, and answer it as written. Throws a {@link DesignError} when there is no such comment. */
export async function changeComment(data: string, folder: string, id: string, change: (comment: Comment) => Comment): Promise<Comment> {
  const comments = await readComments(data, folder)
  const at = comments.findIndex(comment => comment.id === id)
  if (at === -1) throw new DesignError(`design ${folder} has no comment ${id}`)
  const next = change(comments[at]!)
  comments[at] = next
  await writeComments(data, folder, comments)
  return next
}

