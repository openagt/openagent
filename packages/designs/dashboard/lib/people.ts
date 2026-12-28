import { useMemo } from 'react'
import { usePerson, usePolled, type ModuleHost, type ModuleHostPerson } from '@openagt/ui/module'
import type { Comment, Writer } from '../../src/thread.js'
import { designsClient } from './client.js'
import { commentSessions, useSessions, type Sessions } from './list.js'

// Who wrote in a design's threads, as the sidebar's Log shows people and sessions: a person by
// their picture (the one their team login brought, else the one the project's git host has for
// their email, else your own, for what you wrote), and a session by what ran it.

/** The sessions a design's threads name, and the people's pictures, by their email lowered. */
export interface People {
  sessions: Sessions
  pictures: Readonly<Record<string, string>>
  /** You, as this OpenAgent knows you: what you wrote has your picture. */
  me?: { name: string; email?: string; login?: string; avatar?: string } | undefined
}

export const NO_PEOPLE: People = { sessions: {}, pictures: {} }

/** How often the git host is asked again for the people's pictures: they change rarely. */
const PICTURES_EVERY_MS = 10 * 60_000

/** The people and sessions of a design's comments, and of the session that made it. */
export function usePeople(host: ModuleHost, projectId: string, comments: readonly Comment[], maker?: string | undefined): People {
  const sessions = useSessions(host, projectId, [...(maker !== undefined ? [maker] : []), ...commentSessions(comments)])
  const emails = [...new Set(comments.flatMap(comment => [comment.by, ...comment.replies.filter(reply => !reply.agent).map(reply => reply.by)]).flatMap(by => (by.email && !by.avatar ? [by.email.toLowerCase()] : [])))].sort()
  const key = emails.join(',')
  const { value: accounts } = usePolled<ModuleHostPerson[]>(key === '' ? null : () => designsClient(host).people(projectId, { emails: key.split(',') }), [], PICTURES_EVERY_MS, [projectId, key], 'previous')
  const { person: me } = usePerson()
  const pictures = useMemo(() => Object.fromEntries(accounts.flatMap(account => (account.avatar ? [[account.email.toLowerCase(), account.avatar] as const] : []))), [accounts])
  return { sessions, pictures, me: me ?? undefined }
}

/** A writer's picture: their team login's, else the git host's for their email, else yours when it is you. */
export function pictureOf(people: People, writer: Writer): string | undefined {
  if (writer.avatar) return writer.avatar
  const email = writer.email?.toLowerCase()
  if (email && people.pictures[email]) return people.pictures[email]
  const me = people.me
  const isMe = me !== undefined && ((email !== undefined && email === me.email?.toLowerCase()) || (writer.login !== undefined && writer.login === me.login) || (email === undefined && writer.login === undefined && writer.name === me.name))
  return isMe ? me.avatar : undefined
}
