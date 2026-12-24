// What a report says as an issue: who reported it, when the account it is posted as is not their
// own, the person's text, then a line the plugin adds about where it was seen. The panel shows that
// line before Post, built here too, so what is posted is what was seen: the repository is public,
// and a page's address names its project.

/** The longest title GitHub takes. */
export const TITLE_MAX = 256
/** The longest text taken: GitHub's limit on a body, less the room for what is added to it. */
export const TEXT_MAX = 60_000

/** Where a report was written: what the browser says of itself, and OpenAgent's version. */
export interface Seen {
  /** The page's path, with no host: `/shop/tickets`. */
  page: string
  /** The browser and its system, in a few words: "Chrome 143 on macOS". */
  browser: string
  /** The window's size in CSS pixels: "1280×800". */
  window: string
  /** OpenAgent's version. */
  version: string
}

/** Who reported it, as the dashboard knows them: their name, their GitHub username, or both. */
export interface Reporter {
  name?: string
  login?: string
}

/** One line of what the person typed or the browser said, with nothing that would break out of where it stands. */
function oneLine(text: string, max: number): string {
  return text.replace(/[`\r\n]+/g, ' ').trim().slice(0, max)
}

/** The line a report ends with: where it was seen. What the panel shows before Post. */
export function seenLine(seen: Seen): string {
  const version = oneLine(seen.version, 40)
  return [`Page \`${oneLine(seen.page, 200)}\``, version && `OpenAgent ${version}`, oneLine(seen.browser, 80), oneLine(seen.window, 20)].filter(part => part !== '').join(' · ')
}

/**
 * Who reported it, in words: none when nothing is known of them. The issue check reads the username back from it
 * (`reportedBy` in @openagt/github-auto-reply, #2973), so a name has no `@`: only the username can be read as one.
 */
export function reporterLine(reporter: Reporter): string | undefined {
  const name = reporter.name === undefined ? '' : oneLine(reporter.name.replaceAll('@', ''), 60)
  const login = reporter.login === undefined ? '' : `@${reporter.login}`
  const who = name && login ? `${name} (${login})` : name || login
  return who ? `_Reported by ${who}, from OpenAgent's dashboard._` : undefined
}

/** The issue's body: who reported it when `reporter` says so, the text, then where it was seen. The attachments are added after it by `gh`. */
export function bodyOf({ text, seen, reporter }: { text: string; seen: Seen; reporter?: Reporter | undefined }): string {
  const by = reporter && reporterLine(reporter)
  return [...(by ? [by] : []), ...(text.trim() ? [text.trim()] : []), `<sub>${seenLine(seen)}</sub>`].join('\n\n') + '\n'
}

/** The browser and its system, in a few words, from what it sends as its user agent. */
export function browserOf(userAgent: string): string {
  const version = (name: string) => new RegExp(`${name}/(\\d+)`).exec(userAgent)?.[1]
  const browser =
    version('Edg') !== undefined ? `Edge ${version('Edg')}`
    : version('Firefox') !== undefined ? `Firefox ${version('Firefox')}`
    : version('Chrome') !== undefined ? `Chrome ${version('Chrome')}`
    : /Safari\//.test(userAgent) && version('Version') !== undefined ? `Safari ${version('Version')}`
    : undefined
  const system = /iPhone|iPad/.test(userAgent) ? 'iOS' : /Android/.test(userAgent) ? 'Android' : /Mac OS X/.test(userAgent) ? 'macOS' : /Windows/.test(userAgent) ? 'Windows' : /Linux|X11/.test(userAgent) ? 'Linux' : undefined
  return [browser ?? 'A browser', ...(system ? [`on ${system}`] : [])].join(' ')
}
