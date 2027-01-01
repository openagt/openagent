/**
 * Whether `value` names a branch the way git lets a branch be named (`git check-ref-format
 * --branch`), told without running git. A branch a session starts from ends up on a command line, so a
 * word that could be read there as an option (a leading `-`), or that git would read as something
 * other than one branch (`a..b`, `x@{1}`, `HEAD`), is not a name.
 */
export function isBranchName(value: unknown): value is string {
  if (typeof value !== 'string' || value === '' || value.length > 255) return false
  if (value === 'HEAD' || value === '@' || value.startsWith('-')) return false
  // What git refuses anywhere in a ref: a space, a control character, and the characters its
  // revision syntax uses.
  if (/[\x00-\x20\x7f~^:?*[\\]/.test(value) || value.includes('..') || value.includes('@{')) return false
  if (value.endsWith('.')) return false
  return value.split('/').every(part => part !== '' && !part.startsWith('.') && !part.endsWith('.lock'))
}

/** Where a clone keeps origin's copy of its branches. */
const ON_ORIGIN = 'refs/remotes/origin/'

/**
 * How a session is told to start from a branch as origin has it, rather than as this clone does: the
 * full name of origin's copy, the one spelling a branch of this clone cannot be taken for. What
 * hands it to `git worktree add` fetches that copy first.
 */
export function publishedBase(branch: string): string {
  return `${ON_ORIGIN}${branch}`
}

/** The branch's name a {@link publishedBase} is of, as a person reads it; nothing for a base that is a branch of this clone. */
export function publishedBranch(base: string): string | undefined {
  return base.startsWith(ON_ORIGIN) ? base.slice(ON_ORIGIN.length) : undefined
}
