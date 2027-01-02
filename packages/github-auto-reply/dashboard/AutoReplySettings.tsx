import { useState, type ReactNode } from 'react'
import { Checkbox, CodeWords, NO_PROJECT, PLUGINS_SETTINGS, ProjectMark, SavedMark, SettingsRowShapes, SettingsSection, Slot, Switch, cn, inPlace, rpcClient, useModuleHost, useOpenAgentDown, usePolled, useProjectLabel, useProjects, useSaved, type ProjectSummary, type UiSettingsProps } from '@openagt/ui/module'
import { changedAt, OTHER_REPOS, type AutoReplies, type AutoReply, type AutoReplyChange, type Trigger } from '../src/auto-reply.js'

// Settings › Auto reply (#3467): what agents do on GitHub with nobody asking, repo by repo: the repo of each project, off until a
// person switches it on, then a box for each thing; and the repos that are no project's, all as one.

const ABOUT = 'What agents do on GitHub without being asked. Mentions and comments to an agent are always answered.'

/** The boxes of a repo, as the page groups them. */
const GROUPS: readonly { title: string; boxes: readonly { trigger: Trigger; label: string }[] }[] = [
  {
    title: 'Answer new',
    boxes: [
      { trigger: 'issues', label: 'Issues by people' },
      { trigger: 'agentIssues', label: 'Issues by agents' },
      { trigger: 'discussions', label: 'Discussions' },
    ],
  },
  {
    title: "Continue an agent's pull request after",
    boxes: [
      { trigger: 'checks', label: 'Failed checks' },
      { trigger: 'conflicts', label: 'Conflicts' },
      { trigger: 'commits', label: 'Commits by people' },
      { trigger: 'merges', label: 'Its merge' },
    ],
  },
]

/** Projects are on GitHub by their repository's address. */
const GITHUB = 'github.com/'

/** A repo of the page: its address, and the first project on it: the one with GitHub replies on, where one has. */
interface Repo {
  address: string
  project: ProjectSummary
  heard: boolean
}

/** The repos of `projects`, each once, in their order; `on`, the projects with GitHub replies on, without which nothing is heard there. */
function reposOf(projects: readonly ProjectSummary[], on: readonly { id: string }[]): Repo[] {
  const repos = new Map<string, Repo>()
  for (const project of projects) {
    const address = project.remote
    if (!address?.startsWith(GITHUB) || repos.get(address)?.heard) continue
    repos.set(address, { address, project, heard: on.some(({ id }) => id === project.id) })
  }
  return [...repos.values()]
}

/** What a save answered: done, or why not. */
type Saved = { ok: true } | { ok: false; error: string }
type Change = (repo: string, change: AutoReplyChange) => Promise<Saved>

/** Auto reply in each repo as read, with the changes that no read has brought back yet, and what changes it. */
function useAutoReplies(projectId: string) {
  const host = useModuleHost()
  const server = rpcClient<typeof import('../src/server.js')>(host)
  const read = usePolled<AutoReplies | undefined>(() => server.autoReplies(projectId, {}), undefined, 10_000, [projectId], { remember: 'github-auto-reply:repos' })
  const [changed, setChanged] = useState<AutoReplies>({})
  const [error, setError] = useState<string>()
  const change: Change = async (repo, change) => {
    setError(undefined)
    const next = changedAt(new Date().toISOString(), changed[repo] ?? read.value?.[repo] ?? {}, change)
    setChanged(was => ({ ...was, [repo]: next }))
    const answer = await server.saveAutoReply(projectId, { repo, ...change }).then(
      (): Saved => ({ ok: true }),
      (err: unknown): Saved => ({ ok: false, error: err instanceof Error ? err.message : String(err) }),
    )
    await read.reload().catch(() => {})
    // But for a repo changed again meanwhile, whose own save is on its way.
    setChanged(was => (was[repo] === next ? Object.fromEntries(Object.entries(was).filter(([one]) => one !== repo)) : was))
    if (!answer.ok) setError(`Could not save it: ${answer.error}`)
    return answer
  }
  return { read, saved: read.value && { ...read.value, ...changed }, change, error }
}

export function AutoReplySettings({ projects: on }: UiSettingsProps) {
  // The plugin is kept per project: it is called in one that has it on.
  const { read, saved, change, error } = useAutoReplies(on[0]?.id ?? NO_PROJECT)
  const repos = reposOf(useProjects(), on)
  return (
    <SettingsSection description={ABOUT}>
      {read.failing && saved === undefined ? (
        <p role="alert" className="text-xs text-danger">
          Could not read what is on.
        </p>
      ) : (
        <Slot of={{ value: saved, state: saved ? 'fresh' : 'unknown' }} shape={<SettingsRowShapes rows={3} />}>
          {saved =>
            saved && (
              <ul aria-label="Repos" className="divide-y divide-hairline rounded-lg border border-hairline bg-card">
                {repos.map(repo => (
                  <RepoRow key={repo.address} repo={repo} set={saved[repo.address] ?? {}} onChange={to => change(repo.address, to)} />
                ))}
                <Row name="Other repos" about="Repos that aren't a project in OpenAgent: agents review the commits people push to their pull requests." on={saved[OTHER_REPOS]?.on !== undefined} onChange={to => change(OTHER_REPOS, to)} />
              </ul>
            )
          }
        </Slot>
      )}
      {error !== undefined && (
        <p role="alert" className="text-xs text-danger">
          <CodeWords text={error} />
        </p>
      )}
    </SettingsSection>
  )
}

function RepoRow({ repo: { address, project, heard }, set, onChange }: { repo: Repo; set: AutoReply; onChange: (change: AutoReplyChange) => Promise<Saved> }) {
  const host = useModuleHost()
  const label = useProjectLabel()(project.id, project.name)
  const down = useOpenAgentDown()
  return (
    <Row
      name={address.slice(GITHUB.length)}
      mark={<ProjectMark project={{ ...project, name: label }} />}
      on={heard && set.on !== undefined}
      locked={!heard}
      {...(heard
        ? {}
        : {
            about: (
              <>
                The plugin “GitHub replies” is off in {label}.{' '}
                <a href={host.settingsHref(PLUGINS_SETTINGS, project.id)} onClick={inPlace(() => host.openSettings(PLUGINS_SETTINGS, project.id))} className="focus-ring rounded-sm text-foreground underline decoration-foreground/35 underline-offset-3 hover:decoration-foreground">
                  Turn it on
                </a>
              </>
            ),
          })}
      onChange={onChange}
    >
      {change => (
        <div className="mt-3 flex flex-col gap-3 pl-8">
          {GROUPS.map(({ title, boxes }) => (
            <div key={title} role="group" aria-label={title}>
              <p className="text-xs text-muted-foreground">{title}</p>
              <div className="mt-2 flex flex-wrap gap-x-5 gap-y-2">
                {boxes.map(({ trigger, label }) => (
                  <label key={trigger} className="flex cursor-pointer items-center gap-2 text-sm whitespace-nowrap">
                    <Checkbox checked={set.boxes?.[trigger] !== false} disabled={down} onCheckedChange={on => change({ trigger, on: on === true })} />
                    {label}
                  </label>
                ))}
              </div>
            </div>
          ))}
        </div>
      )}
    </Row>
  )
}

/** A repo: its name and its switch, and once it is on, its boxes (`children`), given what changes one. `locked`: it cannot be switched, as `about` says. */
function Row({ name, mark, about, on, locked = false, onChange, children }: { name: string; mark?: ReactNode; about?: ReactNode; on: boolean; locked?: boolean; onChange: (change: AutoReplyChange) => Promise<Saved>; children?: (change: (change: AutoReplyChange) => void) => ReactNode }) {
  const down = useOpenAgentDown()
  const { saved, confirm } = useSaved()
  const change = (to: AutoReplyChange): void => void confirm(onChange(to))
  return (
    <li aria-label={name} className="px-4 py-3">
      <div className="flex min-h-5 items-center gap-3">
        {mark}
        <h3 className={cn('min-w-0 flex-1 truncate text-sm font-medium', locked && 'text-muted-foreground')}>{name}</h3>
        {saved && <SavedMark />}
        <Switch checked={on} disabled={down || locked} aria-label={`Auto reply in ${name}`} onCheckedChange={on => change({ on: on === true })} />
      </div>
      {about !== undefined && <p className={cn('mt-1 pr-10 text-xs text-muted-foreground', mark !== undefined && 'pl-8')}>{about}</p>}
      {on && children?.(change)}
    </li>
  )
}
