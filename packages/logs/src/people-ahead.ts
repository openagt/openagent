import { sessionsOf } from '@openagt/sessions'
import { gitAccountsOf } from '@openagt/git-branches/plugin'
import type { AppContext } from '@openagt/ui/plugin'

/**
 * Who the people of each project's sessions are at its git host, asked as the app starts, so the
 * first list of sessions a page opens draws their pictures at once: each is a question to the host,
 * which the module answering for it keeps. Never throws: what was not read is the page's to ask again.
 */
export async function readPeopleAhead(app: AppContext): Promise<void> {
  const projects = await app.projects().catch(() => [])
  await Promise.allSettled(
    projects.map(async project => {
      const people = new Set((await sessionsOf(app.plugins).list(project)).flatMap(run => run.person ?? []))
      if (people.size > 0) await gitAccountsOf(app.plugins).people(project.dir, [...people])
    }),
  )
}
