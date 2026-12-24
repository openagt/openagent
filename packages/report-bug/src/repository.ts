/** Where a report is posted: OpenAgent's own repository on GitHub, which is public. */
export const REPOSITORY = 'openagt/openagent'

/** Why no picture or video can go with a report: this computer's `gh` does not attach files, or GitHub takes none from the account. */
export type CannotAttach = 'gh-too-old' | 'no-write-access'

/** What the person is told where `gh` on this computer cannot attach a file to an issue. */
export const GH_TOO_OLD = 'The GitHub CLI (gh) on this computer is too old to attach a picture or a video: update gh, then post again.'

/**
 * What the person is told where the account a report goes out as cannot write to the repository:
 * `gh` attaches a file only for one that can ("attaching files requires write access to the
 * repository"), and makes no issue.
 */
export function noWriteAccess(login: string): string {
  return `@${login} cannot write to ${REPOSITORY}, and GitHub takes a picture or a video only from an account that can: remove them to post the text alone.`
}

/** Where GitHub's own page says how `gh` is installed and updated. */
export const GH_UPDATE_URL = 'https://github.com/cli/cli#installation'
