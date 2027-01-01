import { vi } from 'vitest'
import { readSessions, type ModuleSession } from '@openagt/sessions/parts'
import type { ReactElement } from 'react'
import { fireEvent, screen } from '@testing-library/react'
import type { ModuleHost } from '@openagt/ui/module'
import markdown from '@openagt/ui-renderer-markdown/dashboard'
import { answering, answeringCalls, computerRenders, fakeHost as hostFor, mountedOf, openMenu, renderWithHost as rendered, type Answers, type FakeHost, type MountedModules } from '@openagt/ui/module/testing'

export { NO_MODULES, type Answers, type FakeHost } from '@openagt/ui/module/testing'

/** What draws markdown on a tickets page, as the dashboard has it: the module that draws it. */
export const MARKDOWN = computerRenders(markdown, '@openagt/ui-renderer-markdown')

/** The modules a tickets page is drawn beside: only the one that draws markdown. */
export const WITH_MARKDOWN: MountedModules = mountedOf({ renders: MARKDOWN })

/** Render `ui` as the dashboard draws a module (`@openagt/ui/module/testing`), its markdown drawn as the dashboard draws it unless `modules` say otherwise. */
export function renderWithHost(ui: ReactElement, host: ModuleHost, modules: MountedModules = WITH_MARKDOWN) {
  return rendered(ui, host, modules)
}

// The dashboard as a tickets page sees it, faked: the module's server part and its command
// answered by one table, a read by its function (`list`, `meta`, `show <file>`) and a change by the
// command's line (`release <file> --force`), and each project's sessions as `agents` lists them (`readSessions`, stood in for by `vitest.setup.ts`).

/** A host whose server part and `tickets` command answer from `answers`; a call or a command line with no answer fails, naming itself. */
export function fakeHost(answers: Answers = {}, sessions: Record<string, ModuleSession[]> = {}): FakeHost {
  vi.mocked(readSessions).mockReset().mockImplementation(async projectId => sessions[projectId] ?? [])
  return hostFor('@openagt/tickets', {
    call: answeringCalls(answers),
    act: answering('tickets', answers),
    startSession: async () => ({ ok: true as const, sessionId: 'started' }),
  })
}

/**
 * Take a start button's "Configure first, then run" (#1507): open the chevron named
 * `menuAriaLabel`, then click the entry. Shared, because every page of this package that starts an
 * agent has this second half.
 */
export async function configureFirst(menuAriaLabel: string | RegExp): Promise<void> {
  await openMenu(await screen.findByRole('button', { name: menuAriaLabel }))
  fireEvent.click(await screen.findByText('Configure first, then run'))
}
