// The line a report from the dashboard opens with when it is posted as an account that is not the
// reporter's own, an agent's (`@openagt/report`): who reported it. The issue check reads it back, so
// such a report is answered as that person's own issue (#2973): one place writes it and reads it.

/** Who reported it, as the dashboard knows them: their name, their GitHub username, or both. */
export interface Reporter {
  name?: string
  login?: string
}

/** A GitHub username: letters, digits and single hyphens, no hyphen first. */
const LOGIN = '[A-Za-z0-9](?:[A-Za-z0-9-]{0,38})'

/** The line, read back: whoever it names by username is its group. */
const LINE = new RegExp(`^_Reported by (?:[^@\\n]* \\()?@(${LOGIN})\\)?, from OpenAgent's dashboard\\._$`)

/**
 * Who reported it, in words: none when nothing is known of them. A name has no `@` nor anything that
 * breaks the line, so only the username can be read back as one.
 */
export function reportedByLine({ name, login }: Reporter): string | undefined {
  const named = name === undefined ? '' : name.replace(/[`@\r\n]+/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 60)
  const at = login === undefined ? '' : `@${login}`
  const who = named && at ? `${named} (${at})` : named || at
  return who ? `_Reported by ${who}, from OpenAgent's dashboard._` : undefined
}

/** The username of whoever a report's body `body` says reported it, by its first line ({@link reportedByLine}); none for any other body. */
export function reportedBy(body: string): string | undefined {
  return LINE.exec(body.split(/\r?\n/, 1)[0]!.trim())?.[1]
}
