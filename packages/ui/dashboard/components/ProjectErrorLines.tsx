import { TriangleAlert } from 'lucide-react'
import { CodeWords } from './Logins.js'
import type { ProjectError } from '../../src/index.js'
import { formatAge } from '../lib/format-date.js'

// What the person has to fix in the project (#1500), under the box of its "New agent session" page:
// what the modules on in it say needs setting up, each a quiet line said until its condition is
// gone. This renders exactly what the project list carries: no state of its own, and nothing to
// dismiss: the way to make it go away is to fix the thing it names.

/** A notice under the launcher's box: grey words after a mark, as wide as the box. */
export const NOTICE = 'flex items-start gap-2 text-sm text-muted-foreground'
/** Its mark, on the first line of its words. */
export const NOTICE_MARK = 'mt-0.5 size-4 shrink-0'

export function ProjectErrorLines({ errors: all }: { errors: ProjectError[] | undefined }) {
  // One a press fixes is said with its press (ProjectItemsLine): said once, there.
  const errors = all?.filter(error => !error.fixed)
  if (!errors || errors.length === 0) return null
  return (
    <>
      {errors.map(error => {
        // Since when, so a week-old failure does not read like a blip that will pass.
        const since = error.since !== undefined ? ` · since ${formatAge(error.since)}` : ''
        return (
          <p key={error.id} role="alert" className={NOTICE}>
            <TriangleAlert className={`${NOTICE_MARK} text-danger`} aria-hidden />
            <span className="min-w-0 break-words whitespace-pre-line">
              <span className="font-medium text-foreground">{error.title}</span>
              {since}
              {/* One sentence after the other: the headline may end one itself. */}
              {error.message !== undefined && <CodeWords text={`${/[.!?:]$/.test(error.title + since) ? '' : '.'} ${error.message}`} />}
            </span>
          </p>
        )
      })}
    </>
  )
}
