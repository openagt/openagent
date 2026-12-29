import { gitAccounts } from '@openagt/github'
import type { AppContext } from '@openagt/ui/plugin'

/**
 * Who the people of each project's sessions are at its git host, asked as the app starts, so the
 * first list of sessions a page opens draws their pictures at once: each is a question to the host,
 * which github keeps. Never throws: what was not read is the page's to ask again.
 */
export async function readPeopleAhead(app: AppContext): Promise<void> {
  const projects = await app.projects().catch(() => [])
  await Promise.allSettled(
    projects.map(async project => {
      const people = new Set((await app.runs(project)).flatMap(run => run.person ?? []))
      if (people.size > 0) await gitAccounts.people(project.dir, [...people])
    }),
  )
}
