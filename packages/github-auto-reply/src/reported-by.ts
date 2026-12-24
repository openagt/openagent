// A report the dashboard's "Report a bug" posts as one of OpenAgent's accounts, for a person, opens with who reported
// it: `_Reported by Suleiman Shahbari (@suleimansh), from OpenAgent's dashboard._`. @openagt/report-bug writes that line
// (`reporterLine`); this reads the username back, so the issue check answers the report as that person's own (#2973).
// The test reads back what @openagt/report-bug writes, so the two cannot drift apart.

/** A GitHub username: letters, digits and single hyphens, no hyphen first. */
const LOGIN = '[A-Za-z0-9](?:[A-Za-z0-9-]{0,38})'

/** The line, read back: whoever it names by username is its group. A name holds no `@`, so only the username is read. */
const LINE = new RegExp(`^_Reported by (?:[^@\\n]* \\()?@(${LOGIN})\\)?, from OpenAgent's dashboard\\._$`)

/** The username of whoever a report's body `body` says reported it, by its first line; none for any other body. */
export function reportedBy(body: string): string | undefined {
  return LINE.exec(body.split(/\r?\n/, 1)[0]!.trim())?.[1]
}
