import { mkdir } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { setTimeout as sleep } from 'node:timers/promises'
import type { UpdateChange, UpdateFrom, UpdateSource } from '@openagt/ui/cli'

/**
 * The demo's updates of OpenAgent (`demo.ts`), offline and the same each time: a git checkout that
 * follows GitHub main, or an install from npm that follows its releases, with the updates `out`
 * coming in on top of what runs, or none. An update takes a few seconds to get ready, then waits for
 * the next start: the demo's dashboard has no launcher. Its folders are in the demo's own temporary
 * folder, which goes with it.
 */

/** Set by the demo for its dashboard: `checkout` or `npm`, the install whose updates it shows, with updates out; unset, a checkout that runs main. */
export const DEMO_UPDATES_ENV = 'DEMO_UPDATES'

const REPO = 'https://github.com/openagt/openagent'

/** A commit's page. */
const commitUrl = (hash: string): string => `${REPO}/commit/${hash}`

/** The page of the pull request a title of {@link TITLES} names last. */
const pullUrl = (title: string): string => `${REPO}/pull/${/\(#(\d+)\)$/.exec(title)![1]}`

/** npm's list of the package's releases. */
const VERSIONS_PAGE = 'https://www.npmjs.com/package/@openagt/dashboard?activeTab=versions'

/** OpenAgent's last commits, newest first, as the demo's main has them. */
const TITLES = [
  "A box open in two tabs follows the other's draft while it still shows what that one kept (#2729)",
  'A reminder wake says only that comments are still owed, no comment bubble (#2727)',
  'A session woken on a thread hears what the other agents wrote there (#2728)',
  'A scheduler session nobody asked for keeps its clock once its session takes the record over (#2726)',
  'A session started from GitHub belongs to whoever called the agent (#2723)',
  'A summary that mentions an approval it lacked is no question (#2721)',
  'Words a session takes that do not call it join Owed on GitHub, answered once it replies (#2719)',
  'The usage limit is an experimental plugin, one line per computer (#2720)',
]

/** How long ago each of them landed, in minutes. */
const AGES = [22, 64, 178, 290, 545, 1_330, 2_710, 2_890]

/** The commits' hashes, made up: the first is the one the update brings. */
const HASHES = ['9f2e1a4', 'b81c07d', '3e6fa92', 'c41d9e2', '57ab0c3', 'e09d4f1', '6a2c8b5', 'd7f3e60'].map(start => start.padEnd(40, '0'))

/** The releases, newest first: one per commit, as OpenAgent publishes one per push to main. */
const VERSIONS = ['0.69.9', '0.69.8', '0.69.7', '0.69.6', '0.69.5', '0.69.4', '0.69.3', '0.69.2']

/** How long an update takes to get ready. */
const READY_MS = 30_000

export function demoUpdates(from: UpdateFrom, out: boolean): UpdateSource {
  const started = Date.now()
  const changes: UpdateChange[] = TITLES.map((title, at) => ({
    id: from === 'checkout' ? HASHES[at]! : VERSIONS[at]!,
    ...(from === 'checkout' ? { name: at === 0 ? 'main' : `main~${at}`, commitUrl: commitUrl(HASHES[at]!) } : {}),
    title,
    at: new Date(started - AGES[at]! * 60_000).toISOString(),
    url: pullUrl(title),
  }))
  // Main moved three commits past what runs; npm has one release past it.
  const coming = !out ? 0 : from === 'checkout' ? 3 : 1
  const ids = changes.map(change => change.id)
  const running = ids[coming]!
  const between = (older: string, newer: string): UpdateChange[] => changes.slice(ids.indexOf(newer), ids.indexOf(older))
  // The branch the demo's checkout follows, picked in Settings: the same commits whichever it is.
  let branch = 'main'
  return {
    from,
    ...(from === 'checkout'
      ? {
          branch: async () => branch,
          follow: async (picked: string) => {
            branch = picked
          },
        }
      : {}),
    running: async () => running,
    name: async id => changes.find(change => change.id === id)?.name,
    newest: async () => ({ to: ids[0]!, behind: coming }),
    folder: async to => join(tmpdir(), 'openagent-updates', to),
    async prepare(_to, folder) {
      await sleep(READY_MS)
      await mkdir(folder, { recursive: true })
    },
    pointAt: async () => {},
    drop: async () => {},
    changes: async (older, newer, max) => (ids.includes(older) && ids.includes(newer) ? between(older, newer).slice(0, max) : []),
    recent: async (to, max) => (ids.includes(to) ? changes.slice(ids.indexOf(to), ids.indexOf(to) + max) : []),
    all: async (older, newer) => (from === 'npm' ? VERSIONS_PAGE : older !== undefined && newer !== undefined ? `${REPO}/compare/${older}...${newer}` : `${REPO}/commits/main`),
    page: async id => (from === 'npm' ? VERSIONS_PAGE : commitUrl(id)),
  }
}
