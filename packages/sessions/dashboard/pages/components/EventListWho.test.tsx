import type { SessionEvent } from '../../../src/log/session-event.js'
import { continuationPrompt } from '@openagt/agent-driver/browser'
import { afterEach, expect, test, vi } from 'vitest'
import { cleanup, fireEvent, render as renderOf, screen, within } from '@testing-library/react'
import type { ReactElement, ReactNode } from 'react'
import { replyCards } from '../../../../github-auto-reply/dashboard/prompt-cards.js'
import { queueCards } from '../../../../tickets/dashboard/queue/prompt-cards.js'
import { ticketsCards } from '../../../../tickets/dashboard/prompt-cards.js'
import { formatClock } from '../../../../ui/dashboard/lib/format-date.js'

vi.mock('../../parts/server.js', () => ({ sessionsServer: { agents: async () => [], naming: async () => true } }))
vi.mock('../../../../ui/dashboard/rpc/preferences.js', () => ({ onPreferences: async () => ({}), patchPreferences: async (patch: object) => patch }))
const { EventList } = await import('./EventList.js')
const { HostServicesContext, INERT_HOST_SERVICES } = await import('../../../../ui/dashboard/lib/host-services.js')
const { ModulesContext, mountedOf } = await import('@openagt/ui/module/testing')

afterEach(cleanup)

// The modules that read what their automations' checks printed (`chat.promptCards`), as the distribution mounts them: the
// chat draws what they read. How each reads its check is its own tests'; what the chat draws of it, these.
const READERS = [
  { place: 'chat.promptCards' as const, id: 'reply', cards: replyCards, package: 'github-auto-reply', projects: ['p1'] },
  { place: 'chat.promptCards' as const, id: 'automations', cards: ticketsCards, package: 'tickets', projects: ['p1'] },
  { place: 'chat.promptCards' as const, id: 'work-queue', cards: queueCards, package: 'queue', projects: ['p1'] },
]
const READING = mountedOf({ options: { 'chat.promptCards': READERS } })
const Reading = ({ children }: { children: ReactNode }) => <ModulesContext.Provider value={READING}>{children}</ModulesContext.Provider>
const render = (ui: ReactElement) => renderOf(ui, { wrapper: Reading })

// Who did what on a session shared by a team, as its chat says it.
const driver = (event: Extract<SessionEvent, { kind: 'driver' }>['event']): SessionEvent => ({ kind: 'driver', event })
const suleiman = { login: 'suleimansh', name: 'Suleiman Shahbari', avatar: 'https://avatars.example.com/s' }
const rom = { login: 'brillout', name: 'Rom', avatar: 'https://avatars.example.com/r' }
const events: SessionEvent[] = [
  driver({ type: 'start', prompt: 'Fix the rounding', by: suleiman }),
  driver({ type: 'text', text: 'Looking.' }),
  driver({ type: 'steered', text: 'Keep the currency symbol.', id: 'm1', by: rom }),
  driver({ type: 'text', text: 'Running the tests.' }),
  { kind: 'act', act: 'Stopped', by: rom },
  { kind: 'end', ok: false, stopped: true },
  driver({ type: 'start', prompt: 'Go on: the stop was not meant.', by: suleiman }),
  driver({ type: 'text', text: 'Done.' }),
  { kind: 'end', ok: true },
  { kind: 'act', act: 'Merged into main', by: rom },
]

test("a message someone else sent names them over it, with their picture; the session's person's messages name nobody", () => {
  const { container } = render(<EventList events={events} person="SuleimanSh" stick={false} />)
  expect(screen.getAllByRole('group', { name: 'Your message' })).toHaveLength(2)
  expect(screen.getByRole('group', { name: 'Message from Rom' }).parentElement?.textContent).toContain('Rom')
  expect(container.querySelector('img[src="https://avatars.example.com/r"]')).toBeTruthy()
  expect(container.querySelector('img[src="https://avatars.example.com/s"]')).toBeNull()
})

test("while the page does not know the session's person yet, no message and no Stop says who: the person's own message is not named for a moment, then moved up", () => {
  const { container, rerender } = render(<EventList events={events} person={null} stick={false} />)
  expect(screen.getAllByRole('group', { name: 'Your message' })).toHaveLength(3)
  expect(container.querySelector('img')).toBeNull()
  expect(screen.getAllByRole('group', { name: 'Done by you' }).map(bubble => bubble.textContent)).toEqual(['Stopped', 'Merged into main'])
  rerender(<EventList events={events} person="suleimansh" stick={false} />)
  expect(screen.getAllByRole('group', { name: 'Your message' })).toHaveLength(2)
  expect(screen.getAllByRole('group', { name: 'Done by Rom' }).map(bubble => bubble.textContent)).toEqual(['Stopped', 'Merged into main'])
})

test("a Stop and a press are each a bubble on the right, as a message is, named over it when someone else pressed it; the message that went on is a message, with no line over it", () => {
  const { container } = render(<EventList events={events} person="suleimansh" stick={false} />)
  const message = screen.getByRole('group', { name: 'Message from Rom' })
  for (const words of ['Stopped', 'Merged into main']) {
    const bubble = screen.getByText(words)
    expect(bubble.getAttribute('aria-label')).toBe('Done by Rom')
    expect(bubble.className).toContain('bg-(--sent)')
    expect(bubble.parentElement!.className).toBe(message.parentElement!.className.trim())
    expect(bubble.parentElement!.textContent).toBe(`Rom${words}`)
    expect(bubble.parentElement!.querySelector('img[src="https://avatars.example.com/r"]')).toBeTruthy()
  }
  expect(screen.queryByText(/Resumed/)).toBeNull()
  // The Stop's own line is its bubble, not a row of its own.
  expect(container.textContent?.match(/Stopped/g)).toHaveLength(1)
})

test("a Stop nobody's press is logged for (a signal) is a rule across the chat, no bubble; the session's own person's names nobody", () => {
  const { rerender } = render(<EventList events={[driver({ type: 'start', prompt: 'go' }), { kind: 'end', ok: false, stopped: true }, driver({ type: 'start', prompt: 'on' })]} stick={false} />)
  expect(screen.getByText('Stopped')).toBeTruthy()
  expect(screen.queryByRole('group', { name: /^Done by/ })).toBeNull()
  rerender(<EventList events={[driver({ type: 'start', prompt: 'go', by: suleiman }), { kind: 'act', act: 'Stopped', by: suleiman }, { kind: 'end', ok: false, stopped: true }]} person="suleimansh" stick={false} />)
  expect(screen.getByRole('group', { name: 'Done by you' }).textContent).toBe('Stopped')
  expect(screen.queryByText('Suleiman')).toBeNull()
})

test("an answer someone else gave names them over it, as their message does", () => {
  const answer = (by: typeof rom): SessionEvent[] => [driver({ type: 'start', prompt: 'go', by: suleiman }), driver({ type: 'start', prompt: continuationPrompt('Which way?', 'Left'), by })]
  const { rerender } = render(<EventList events={answer(rom)} person="suleimansh" stick={false} />)
  expect(screen.getByRole('group', { name: 'Answer from Rom' }).parentElement!.textContent).toBe('RomWhich way?Left')
  rerender(<EventList events={answer(suleiman)} person="suleimansh" stick={false} />)
  expect(screen.getByRole('group', { name: 'Your answer' }).parentElement!.textContent).toBe('Which way?Left')
})

test('what OpenAgent did of itself is said as its own: a session its scheduler started for a comment, its message that went on with it, and a pause to restart', () => {
  const scheduler = { openagent: 'scheduler' as const, automation: 'reply', for: 'brillout' }
  render(
    <EventList
      events={[
        driver({ type: 'start', prompt: '/reply', by: scheduler }),
        driver({ type: 'text', text: 'Replied.' }),
        { kind: 'end', ok: true },
        driver({ type: 'start', prompt: 'New on your pull request', by: { openagent: 'scheduler', automation: 'reply' } }),
        driver({ type: 'text', text: 'Working.' }),
        { kind: 'end', ok: false, paused: true, by: { openagent: 'restart' } },
      ]}
      person="suleimansh"
      stick={false}
    />,
  )
  // Under its message one line: the scheduler started the session with its command, no bubble that is only the
  // command; a message of no command says "Scheduler" alone. No line across the chat, nothing over a message.
  expect(screen.getByRole('button', { name: 'Scheduler started this session with /reply' })).toBeTruthy()
  expect(screen.getByRole('button', { name: 'Scheduler' })).toBeTruthy()
  expect(screen.queryByText(/Started by/)).toBeNull()
  expect(screen.getAllByRole('group', { name: 'Message from the scheduler' })).toHaveLength(1)
  expect(screen.getByText('Restarting OpenAgent')).toBeTruthy()
})

test("the scheduler's message: each comment, red check or conflict in one bubble, a line of who and where over its words; the text the agent was sent behind its command", () => {
  const PR = 'https://github.com/openagt/openagent/pull/2618'
  const found = `The scheduler starts this command because its check printed what is below. It says why this session started; what the work is, the command says.\nYou are called on pull request #2618 (${PR}), "Context":\n- @suleimansh commented (${PR}#issuecomment-1):\nCan it change mid-session?\n- @suleimansh on src/a.ts line 12 (${PR}#discussion_r2):\nA typo here.`
  const { container } = render(
    <EventList
      events={[
        driver({ type: 'start', prompt: '/reply', attached: `${found}\n\nOpenAgent brings you new comments.`, found, by: { openagent: 'scheduler', automation: 'reply', for: 'suleimansh' } }),
        driver({ type: 'text', text: 'Answered.' }),
        { kind: 'end', ok: true },
        driver({ type: 'start', prompt: 'go on', by: suleiman }),
        driver({ type: 'steered', text: `New on your pull request #2618 (${PR}):\n- The check "build" failed (https://ci.example/1).\n- It conflicts with main, which moved since.`, by: { openagent: 'scheduler', automation: 'reply' } }),
      ]}
      person="suleimansh"
      stick={false}
    />,
  )
  const [first, second] = screen.getAllByRole('group', { name: 'Message from the scheduler' })
  // Two comments in one bubble, each with its line: the writer's picture, what they did, the place as a link.
  expect(first!.textContent).toBe('@suleimansh commentedPR #2618Can it change mid-session?@suleimansh commented ona.ts:12A typo here.')
  expect(within(first!).getByRole('link', { name: 'PR #2618' }).getAttribute('href')).toBe(`${PR}#issuecomment-1`)
  expect(within(first!).getByRole('link', { name: 'a.ts:12' }).getAttribute('href')).toBe(`${PR}#discussion_r2`)
  expect(container.querySelector('img[src="https://github.com/suleimansh.png?size=32"]')).toBeTruthy()
  // A red check and a conflict are on one card, GitHub's: one line over both, each with its mark (the text as written: no module draws Markdown here).
  expect(second!.textContent).toBe('GitHubPR #2618The check [build](https://ci.example/1) failed.It conflicts with main, which has new commits.')
  expect(second!.querySelector('svg.text-danger')).toBeTruthy()
  expect(second!.querySelector('svg.text-warning')).toBeTruthy()
  expect(within(second!).getByRole('link', { name: 'PR #2618' }).getAttribute('href')).toBe(PR)
  // What was written for the agent is behind the command, beside the time.
  expect(container.textContent).not.toContain('The scheduler starts this command')
  expect(container.textContent).not.toContain('OpenAgent brings you')
  fireEvent.click(screen.getByRole('button', { name: 'Scheduler started this session with /reply' }))
  expect(container.textContent).toContain('The scheduler starts this command')
  expect(container.textContent).toContain('OpenAgent brings you new comments.')
  expect(screen.getByRole('region', { name: 'Message from the scheduler' }).textContent).toContain('/reply')
})

test("under each of the scheduler's messages its automation's command, a working session's too", () => {
  const PR = 'https://github.com/openagt/openagent/pull/2618'
  render(
    <EventList
      events={[
        driver({ type: 'start', prompt: '/update-tickets', by: { openagent: 'scheduler', automation: 'update-tickets' } }),
        driver({ type: 'text', text: 'Updated.' }),
        { kind: 'end', ok: true },
        driver({ type: 'start', prompt: 'and answer the review', by: suleiman }),
        driver({ type: 'steered', text: `New on your pull request #2618 (${PR}):\n- It conflicts with main, which moved since.`, by: { openagent: 'scheduler', automation: 'reply' } }),
      ]}
      person="suleimansh"
      stick={false}
    />,
  )
  // A message handed to the session at work is its automation's too.
  expect(screen.getByRole('button', { name: 'Scheduler started this session with /update-tickets' })).toBeTruthy()
  expect(screen.getByRole('button', { name: 'Scheduler ran /reply' })).toBeTruthy()
})

test("a session the scheduler started for a new issue: the issue in its bubble, who opened it, its number and title, not the command", () => {
  const url = 'https://github.com/openagt/openagent/issues/2628'
  const found = `The scheduler starts this command because its check printed what is below. It says why this session started; what the work is, the command says.\nA new issue: #2628, "Using Ctrl-K to select projects" (${url}), opened by @brillout, who can write to the project.`
  const by = { openagent: 'scheduler' as const, automation: 'reply' }
  render(<EventList events={[driver({ type: 'start', prompt: '/reply', attached: `${found}\n\nOpenAgent brings you new comments.`, found, by })]} person="suleimansh" stick={false} />)
  expect(screen.getByRole('group', { name: 'Message from the scheduler' }).textContent).toBe('@brillout openedissue #2628Using Ctrl-K to select projects')
  expect(screen.getByRole('link', { name: 'issue #2628' }).getAttribute('href')).toBe(url)
  expect(screen.getByRole('button', { name: 'Scheduler started this session with /reply' })).toBeTruthy()
})

test("a ticket sync: a changed issue and a merged pull request, each with its title, in today's style; what the page cannot read, as the check printed it", () => {
  const FOUND = 'The scheduler starts this command because its check printed what is below. It says why this session started; what the work is, the command says.'
  const by = { openagent: 'scheduler' as const, automation: 'update-tickets' }
  const found = `${FOUND}\nAn issue changed: #2637, "Frontend deploy sync" (https://github.com/o/r/issues/2637).\nA pull request merged: #2650, "An open page stays put" (https://github.com/o/r/pull/2650), merged by @suleimansh.\n- It closes the ticket "Frontend deploy sync" (tickets/2026-12-09_frontend-deploy-sync.md).`
  render(
    <EventList
      events={[
        driver({ type: 'start', prompt: '/update-tickets', found, by }),
        driver({ type: 'text', text: 'Updated.' }),
        { kind: 'end', ok: true },
        driver({ type: 'start', prompt: '/update-tickets\n\nThe scheduler continues this session with this command because its check said what is below for it.\nNothing was imported yet: this is the first import.', by }),
      ]}
      person="suleimansh"
      stick={false}
    />,
  )
  const [sync, unread] = screen.getAllByRole('group', { name: 'Message from the scheduler' })
  expect(sync!.textContent).toBe('Changed on GitHub ·issue #2637Frontend deploy sync@suleimansh mergedPR #2650An open page stays putCloses the ticket Frontend deploy sync')
  expect(within(sync!).getByRole('link', { name: 'issue #2637' }).getAttribute('href')).toBe('https://github.com/o/r/issues/2637')
  expect(within(sync!).getByRole('link', { name: 'PR #2650' }).getAttribute('href')).toBe('https://github.com/o/r/pull/2650')
  expect(unread!.textContent).toBe('Nothing was imported yet: this is the first import.')
})

test("a wake for words still owed is no bubble, its line says so and still opens what the agent was sent; after news, only the news is in the bubble (#2719)", () => {
  // Session 2026-12-11T04-08-18-536Z's wake, as its log has it.
  const comment = 'https://github.com/openagt/openagent/issues/2725#issuecomment-7609659755'
  const reminder = `On GitHub, you were handed these and have not cleared them:\n- @suleimansh on #2725: @suleimansh-agent please ask @brillout-agent, in your own comment, what 4 + 4 is. (${comment})`
  const by = { openagent: 'scheduler' as const, automation: 'reply' }
  const resumed = 'The scheduler continues this session with this command because its check said what is below for it. It says why the session continues; what the work is, the command says.'
  const { container } = render(<EventList events={[driver({ type: 'start', prompt: `/reply\n\n${resumed}\n${reminder}`, by })]} person="suleimansh" stick={false} />)
  expect(screen.queryByRole('group', { name: 'Message from the scheduler' })).toBeNull()
  expect(container.textContent).not.toContain('4 + 4')
  fireEvent.click(screen.getByRole('button', { name: 'Scheduler reminded about a comment not answered yet' }))
  expect(container.textContent).toContain('4 + 4')
  cleanup()

  render(<EventList events={[driver({ type: 'steered', text: `${reminder}\n- @rom on #2725: And? (${comment}0)`, by })]} person="suleimansh" stick={false} />)
  expect(screen.getByRole('button', { name: 'Scheduler reminded about 2 comments not answered yet' })).toBeTruthy()
  cleanup()

  const url = 'https://github.com/o/r/issues/7'
  render(<EventList events={[driver({ type: 'steered', text: `On issue #7 (${url}), since your last turn began:\n- @rom commented (${url}#issuecomment-1):\nAnd this?\n\n${reminder}`, by })]} person="suleimansh" stick={false} />)
  expect(screen.getByRole('group', { name: 'Message from the scheduler' }).textContent).toBe('@rom commentedissue #7And this?')
  expect(screen.getByRole('button', { name: 'Scheduler ran /reply' })).toBeTruthy()
})

test("a Stop's bubble has the time it was pressed under it; a stop that is nobody's press says when on hover, and OpenAgent's who too", async () => {
  const pressed = '2026-12-07T01:12:34.692Z'
  const ended = '2026-12-07T01:12:34.694Z'
  const paused = '2026-12-07T02:00:00.000Z'
  const hover = async (words: string): Promise<string | null> => {
    fireEvent.focus(screen.getByText(words))
    const tip = (await screen.findByRole('tooltip')).textContent
    cleanup()
    return tip
  }
  const stopped = (by: typeof suleiman): SessionEvent[] => [driver({ type: 'start', prompt: 'go', by: suleiman }), { kind: 'act', act: 'Stopped', by, at: pressed }, { kind: 'end', ok: false, stopped: true, at: ended }]
  // Its end can come long after the press: the time is the press's.
  render(<EventList events={stopped(rom)} person="suleimansh" stick={false} />)
  const time = screen.getByRole('group', { name: 'Done by Rom' }).parentElement!.querySelector('time')!
  expect(time.textContent).toBe(formatClock(pressed))
  expect(time.getAttribute('datetime')).toBe(pressed)
  cleanup()
  // No Stop in its log: when it ended.
  render(<EventList events={[driver({ type: 'start', prompt: 'go' }), { kind: 'end', ok: false, stopped: true, at: ended }]} stick={false} />)
  expect(await hover('Stopped')).toBe(`Stopped, ${formatClock(ended)}`)
  // OpenAgent's own stop is its card: who and when on the hover of its title.
  render(<EventList events={[driver({ type: 'start', prompt: 'go' }), { kind: 'end', ok: false, paused: true, by: { openagent: 'restart' }, at: paused }]} stick={false} />)
  expect(await hover('Restarting OpenAgent')).toBe(`Stopped by OpenAgent, to start again, ${formatClock(paused)}`)
})

test("a session the scheduler started for the queue: its entry by its ticket's title, linked to the ticket, and how many more wait; an entry of words alone is those words", async () => {
  const by = { openagent: 'scheduler' as const, automation: 'work-queue' }
  const started = (entries: string[]) => [driver({ type: 'start', prompt: '/work-queue', found: `The scheduler starts this command because its check printed what is below. It says why this session started; what the work is, the command says.\n${JSON.stringify(entries, null, 2)}`, by })]
  const names = async () => ({ 'tickets/a.plan.md': { title: 'Plan: Login page', href: 'tickets/a.md' }, 'tickets/b.md': { title: 'Renamed since' } })
  const modules = mountedOf({ views: { 'app.page': [{ place: 'app.page', id: 'tickets', label: 'Tickets', View: () => null, package: 'a-tickets', projects: ['p1'], names }] }, options: { 'chat.promptCards': READERS } })
  const openPage = vi.fn()
  const chat = (entries: string[]) => (
    <HostServicesContext.Provider value={{ ...INERT_HOST_SERVICES, openPage }}>
      <ModulesContext.Provider value={modules}>
        <EventList events={started(entries)} projectId="p1" stick={false} />
      </ModulesContext.Provider>
    </HostServicesContext.Provider>
  )
  const said = () => screen.getByRole('group', { name: 'Message from the scheduler' })
  const { rerender } = render(chat(['Create tickets/a.plan.md', 'b', 'c']))
  const link = await screen.findByRole('link', { name: 'Plan: Login page' })
  expect(link.getAttribute('href')).toBe('/p1/tickets/a.md')
  fireEvent.click(link)
  expect(openPage).toHaveBeenCalledWith('tickets', ['a.md'], 'p1')
  expect(said().textContent).toBe('From the queuePlan: Login page2 more wait in the queue')
  expect(screen.getByRole('button', { name: 'Scheduler started this session with /work-queue' })).toBeTruthy()
  // A queued link keeps the title it was queued with.
  rerender(chat(['[Cart totals](tickets/b.md)', 'b']))
  expect((await screen.findByRole('link', { name: 'Cart totals' })).getAttribute('href')).toBe('/p1/tickets/b.md')
  expect(said().textContent).toBe('From the queueCart totals1 more waits in the queue')
  rerender(chat(['Tidy the loader']))
  expect(said().textContent).toBe('From the queueTidy the loader')
  expect(within(said()).queryByRole('link')).toBeNull()
})

test("a session the scheduler started with /plan-tickets: a line saying what the list is, then each ticket by its title, linked to it", async () => {
  const by = { openagent: 'scheduler' as const, automation: 'plan-tickets' }
  const entries = ['tickets/2026-12-20_safe-repo-list-emojis.md', 'tickets/gone.md']
  const events = [driver({ type: 'start', prompt: '/plan-tickets', found: `The scheduler starts this command because its check printed what is below. It says why this session started; what the work is, the command says.\n${JSON.stringify(entries, null, 2)}`, by })]
  const names = async () => ({ 'tickets/2026-12-20_safe-repo-list-emojis.md': { title: 'Safe repo list emojis' } })
  const modules = mountedOf({ views: { 'app.page': [{ place: 'app.page', id: 'tickets', label: 'Tickets', View: () => null, package: 'a-tickets', projects: ['p1'], names }] }, options: { 'chat.promptCards': READERS } })
  render(
    <ModulesContext.Provider value={modules}>
      <EventList events={events} projectId="p1" stick={false} />
    </ModulesContext.Provider>,
  )
  const link = await screen.findByRole('link', { name: 'Safe repo list emojis' })
  expect(link.getAttribute('href')).toBe('/p1/tickets/2026-12-20_safe-repo-list-emojis.md')
  // A ticket no page names keeps its path.
  expect(screen.getByRole('group', { name: 'Message from the scheduler' }).textContent).toBe('Tickets that need a planSafe repo list emojistickets/gone.md')
  expect(screen.getByRole('button', { name: 'Scheduler started this session with /plan-tickets' })).toBeTruthy()
})
