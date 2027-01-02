import { useState, type ReactNode } from 'react'
import { Checkbox, CodeWords, NO_PROJECT, PLUGINS_SETTINGS, ProjectMark, SavedMark, SettingsRowShapes, SettingsSection, Slot, Switch, cn, inPlace, rpcClient, useModuleHost, useOpenAgentDown, usePolled, useProjectLabel, useProjects, useSaved, type ProjectSummary, type UiSettingsProps } from '@openagt/ui/module'
import { changedAt, type AutoReply, type AutoReplyChange, type Boxes, type FollowUp, type New, type RepoReply } from '../src/auto-reply.js'

// Settings › Auto reply (#3467): what agents do on GitHub with nobody asking: after what they go on with their pull requests, for
// all repos; and what new they answer, repo by repo: the repo of each project, off until a person switches it on.

const ABOUT = 'What agents do on GitHub without being asked. Mentions and comments to an agent are always answered.'

const FOLLOW_UPS: readonly BoxOf<FollowUp>[] = [
  { box: 'checks', label: 'Failed checks' },
  { box: 'conflicts', label: 'Conflicts' },
  { box: 'commits', label: 'Commits by people' },
  { box: 'merges', label: 'Its merge' },
]

const NEW: readonly BoxOf<New>[] = [
  { box: 'issues', label: 'Issues by people' },
  { box: 'agentIssues', label: 'Issues by agents' },
  { box: 'discussions', label: 'Discussions' },
]

interface BoxOf<Box extends string> {
  box: Box
  label: string
}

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
type Change = (change: AutoReplyChange) => Promise<Saved>

/** Auto reply as read, with the changes that no read has brought back yet, and what changes it. */
function useAutoReply(projectId: string) {
  const host = useModuleHost()
  const server = rpcClient<typeof import('../src/server.js')>(host)
  const read = usePolled<AutoReply | undefined>(() => server.autoReply(projectId, {}), undefined, 10_000, [projectId], { remember: 'github-auto-reply:auto-reply' })
  const [changes, setChanges] = useState<readonly AutoReplyChange[]>([])
  const [error, setError] = useState<string>()
  const change: Change = async change => {
    setError(undefined)
    setChanges(were => [...were, change])
    const answer = await server.saveAutoReply(projectId, change).then(
      (): Saved => ({ ok: true }),
      (err: unknown): Saved => ({ ok: false, error: err instanceof Error ? err.message : String(err) }),
    )
    await read.reload().catch(() => {})
    setChanges(were => were.filter(one => one !== change))
    if (!answer.ok) setError(`Could not save it: ${answer.error}`)
    return answer
  }
  const now = new Date().toISOString()
  return { read, saved: read.value && changes.reduce((set, change) => changedAt(now, set, change), read.value), change, error }
}

export function AutoReplySettings({ projects: on }: UiSettingsProps) {
  // The plugin is kept per project: it is called in one that has it on.
  const { read, saved, change, error } = useAutoReply(on[0]?.id ?? NO_PROJECT)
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
              <div className="flex flex-col gap-6">
                <FollowUps boxes={saved.followUps} onChange={change} />
                <Group title="Answer new issues and discussions" about="In each repo you switch on, from then on.">
                  {repos.length > 0 ? (
                    <ul aria-label="Repos" className="divide-y divide-hairline rounded-lg border border-hairline bg-card">
                      {repos.map(repo => (
                        <RepoRow key={repo.address} repo={repo} set={saved.repos[repo.address] ?? {}} onChange={change} />
                      ))}
                    </ul>
                  ) : (
                    <p className="text-sm text-muted-foreground">No project has a GitHub repo.</p>
                  )}
                </Group>
              </div>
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

/** A part of the page: what it is about, over its card. `end`: at the end of its title. */
function Group({ title, about, end, children }: { title: string; about: string; end?: ReactNode; children: ReactNode }) {
  return (
    <section aria-label={title}>
      <div className="flex min-h-5 items-center gap-3">
        <h3 className="min-w-0 flex-1 text-sm font-semibold">{title}</h3>
        {end}
      </div>
      <p className="mt-1 mb-3 text-xs text-muted-foreground">{about}</p>
      {children}
    </section>
  )
}

/** After what agents go on with their pull requests, in all repos. */
function FollowUps({ boxes, onChange }: { boxes: Boxes<FollowUp>; onChange: Change }) {
  const { saved, confirm } = useSaved()
  return (
    <Group title="Continue an agent's pull request after" about="In all repos. Outside your projects, agents notice only commits by people." end={saved && <SavedMark />}>
      <div className="rounded-lg border border-hairline bg-card px-4 py-3">
        <BoxRow of={FOLLOW_UPS} boxes={boxes} onChange={(followUp, on) => void confirm(onChange({ followUp, on }))} />
      </div>
    </Group>
  )
}

/** Boxes side by side, each ticked until a person unticks it. */
function BoxRow<Box extends string>({ of, boxes, onChange }: { of: readonly BoxOf<Box>[]; boxes: Boxes<Box> | undefined; onChange: (box: Box, on: boolean) => void }) {
  const down = useOpenAgentDown()
  return (
    <div className="flex flex-wrap gap-x-5 gap-y-2">
      {of.map(({ box, label }) => (
        <label key={box} className="flex cursor-pointer items-center gap-2 text-sm whitespace-nowrap">
          <Checkbox checked={boxes?.[box] !== false} disabled={down} onCheckedChange={on => onChange(box, on === true)} />
          {label}
        </label>
      ))}
    </div>
  )
}

/** A repo: its name and its switch, and once it is on, its boxes. Where its project has the plugin off, it cannot be switched. */
function RepoRow({ repo: { address, project, heard }, set, onChange }: { repo: Repo; set: RepoReply; onChange: Change }) {
  const host = useModuleHost()
  const label = useProjectLabel()(project.id, project.name)
  const down = useOpenAgentDown()
  const { saved, confirm } = useSaved()
  const change = (to: { box?: New; on: boolean }): void => void confirm(onChange({ repo: address, ...to }))
  const name = address.slice(GITHUB.length)
  const on = heard && set.on !== undefined
  return (
    <li aria-label={name} className="px-4 py-3">
      <div className="flex min-h-5 items-center gap-3">
        <ProjectMark project={{ ...project, name: label }} />
        <h4 className={cn('min-w-0 flex-1 truncate text-sm font-medium', !heard && 'text-muted-foreground')}>{name}</h4>
        {saved && <SavedMark />}
        <Switch checked={on} disabled={down || !heard} aria-label={`Auto reply in ${name}`} onCheckedChange={on => change({ on: on === true })} />
      </div>
      {!heard && (
        <p className="mt-1 pr-10 pl-8 text-xs text-muted-foreground">
          The plugin “GitHub replies” is off in {label}.{' '}
          <a href={host.settingsHref(PLUGINS_SETTINGS, project.id)} onClick={inPlace(() => host.openSettings(PLUGINS_SETTINGS, project.id))} className="focus-ring rounded-sm text-foreground underline decoration-foreground/35 underline-offset-3 hover:decoration-foreground">
            Turn it on
          </a>
        </p>
      )}
      {on && (
        <div className="mt-3 pl-8">
          <BoxRow of={NEW} boxes={set.boxes} onChange={(box, on) => change({ box, on })} />
        </div>
      )}
    </li>
  )
}
