import type { ReactNode } from 'react'
import {
  Linked,
  CopyButton,
  Facts,
  Panel,
  PanelGroup,
  PROJECT_SETTINGS,
  ProjectMark,
  Tooltip,
  TooltipContent,
  TooltipTrigger,
  formatAge,
  formatBytes,
  formatDateTime,
  inPlace,
  useLoaded,
  useModuleHost,
  usePolled,
  useProjectLabel,
  useProjects,
  type ProjectSummary,
  type UiCardProps,
} from '@openagt/ui/module'
import type { ReadDescription } from '../src/about.js'
import type { Checkouts } from '@openagt/sessions/folder'
import { readAbout, readCheckouts, readIdentityRights } from './calls.js'

// The Overview's Projects card (#2536, Rom: "I don't know what `ticket-platform` is"): what each
// project shown is, and where it lives. Every project on Home, the picked one on a project's page.
// What it is: the description the person wrote in Settings › Project, else the first paragraph of
// its README (or its manifest's description), said to be read from there; else "No description",
// with a way to write one for whoever may. Under it, its repository, the repos added beside it,
// how many checkouts its sessions keep and the disk they take, its folder, its last session and
// when it was added.

/** What each project's folder says it is, by id. */
type About = Record<string, ReadDescription>

const NOTHING_READ: About = {}

const NO_CHECKOUTS: Record<string, Checkouts> = {}

/** Its sessions' checkouts as a fact: "67 checkouts take 1.7 GB"; nothing for a project with none. */
export function checkoutsSaid(checkouts: Checkouts | undefined): string | undefined {
  if (checkouts === undefined || checkouts.count === 0) return undefined
  const count = checkouts.count === 1 ? '1 checkout' : `${checkouts.count} checkouts`
  return checkouts.bytes !== undefined ? `${count} ${checkouts.count === 1 ? 'takes' : 'take'} ${formatBytes(checkouts.bytes)}` : count
}

/** The git hosts whose repository's address is a page to open (`github.com/me/shop` at `https://github.com/me/shop`). */
const BROWSABLE = new Set(['github.com', 'gitlab.com', 'bitbucket.org', 'codeberg.org'])

/** How many repos added beside its own are named on the row: past it, a count, the rest under the pointer. */
const REPOS_NAMED = 3

/** A repository's address as a link where its host has a page for it, else as words. */
function Repository({ address }: { address: string }) {
  const name = address.split('/').slice(1).join('/') || address
  if (!BROWSABLE.has(address.split('/')[0] ?? '')) return <span title={address}>{address}</span>
  return (
    <a href={`https://${address}`} target="_blank" rel="noreferrer" title={address} className="hover:text-foreground hover:underline">
      {name}
    </a>
  )
}

/** The repos added beside the project's own: each named up to {@link REPOS_NAMED}, else how many, each under the pointer. */
function AddedRepos({ repos }: { repos: string[] }) {
  if (repos.length <= REPOS_NAMED) {
    return (
      <span>
        +{' '}
        {repos.map((address, at) => (
          <span key={address}>
            {at > 0 && ', '}
            <Repository address={address} />
          </span>
        ))}
      </span>
    )
  }
  return (
    <Tooltip>
      <TooltipTrigger render={<span className="cursor-default" />}>+ {repos.length} repos</TooltipTrigger>
      <TooltipContent>
        <ul>
          {repos.map(address => (
            <li key={address}>{address}</li>
          ))}
        </ul>
      </TooltipContent>
    </Tooltip>
  )
}

/** What the project is: the person's words, else what its folder says (and where), else that nothing does. */
function Description({ project, read, known, mayChange, writeHref, onWrite }: { project: ProjectSummary; read: ReadDescription | undefined; known: boolean; mayChange: boolean; /** Where its write press goes: Settings › Project, a link there. */ writeHref: string; onWrite: () => void }) {
  if (project.description) return <p className="line-clamp-3 whitespace-pre-line text-muted-foreground" title={project.description}><Linked text={project.description} /></p>
  if (read) {
    return (
      <p className="line-clamp-3 text-muted-foreground" title={`${read.text}\n\nRead from ${read.from}`}>
        <Linked text={read.text} /> <span className="text-xs whitespace-nowrap text-faint-foreground">from {read.from}</span>
      </p>
    )
  }
  // Until the folder is read, nothing: "No description" would flash before what is there.
  if (!known) return null
  return (
    <p className="text-faint-foreground">
      No description
      {mayChange && (
        <>
          {' · '}
          <a href={writeHref} onClick={inPlace(onWrite)} className="text-muted-foreground hover:text-foreground hover:underline">
            Write one
          </a>
        </>
      )}
    </p>
  )
}

/** One project's row: its mark and name (a link to its page), what it is, and its facts. */
function ProjectRow({ project, read, known, mayChange, checkouts }: { project: ProjectSummary; read: ReadDescription | undefined; known: boolean; mayChange: boolean; checkouts: Checkouts | undefined }) {
  const host = useModuleHost()
  const label = useProjectLabel()
  const name = project.label ?? label(project.id, project.name)
  const facts: ReactNode[] = [
    project.remote ? <Repository address={project.remote} /> : 'Local only',
    project.repos && project.repos.length > 0 && <AddedRepos repos={project.repos} />,
    checkoutsSaid(checkouts) !== undefined && (
      <Tooltip>
        <TooltipTrigger render={<span className="cursor-default" />}>{checkoutsSaid(checkouts)}</TooltipTrigger>
        <TooltipContent>The disk its sessions' checkouts and their scratch folders take: each checkout stays while it holds work not merged</TooltipContent>
      </Tooltip>
    ),
    project.lastActivityAt && (
      <Tooltip>
        <TooltipTrigger render={<span className="cursor-default" />}>Last session {formatAge(project.lastActivityAt)}</TooltipTrigger>
        <TooltipContent>{formatDateTime(project.lastActivityAt)}</TooltipContent>
      </Tooltip>
    ),
    <Tooltip>
      <TooltipTrigger render={<span className="cursor-default" />}>Added {formatAge(project.addedAt)}</TooltipTrigger>
      <TooltipContent>{formatDateTime(project.addedAt)}</TooltipContent>
    </Tooltip>,
  ]
  return (
    <li aria-label={name} className="relative flex min-w-0 items-start gap-3 px-4 py-3 text-sm before:absolute before:top-0 before:right-4 before:left-4 before:h-px not-first:before:bg-hairline">
      <span className="flex h-5 shrink-0 items-center">
        <ProjectMark project={{ ...project, name }} />
      </span>
      <div className="min-w-0 flex-1 space-y-1">
        <p className="flex min-w-0 items-baseline gap-2">
          <a
            href={host.projectHref(project.id)}
            onClick={inPlace(() => host.openProject(project.id))}
            className="min-w-0 truncate font-medium hover:underline"
          >
            {name}
          </a>
          {/* Its repository's name beside a name the person gave it: what it is called on disk and at its host. */}
          {project.label !== undefined && project.label !== project.name && <span className="min-w-0 shrink truncate text-xs text-faint-foreground">{project.name}</span>}
        </p>
        <Description project={project} read={read} known={known} mayChange={mayChange} writeHref={host.settingsHref(PROJECT_SETTINGS, project.id)} onWrite={() => host.openSettings(PROJECT_SETTINGS, project.id)} />
        <Facts facts={facts} className="text-xs text-faint-foreground tabular-nums" />
        <p className="flex min-w-0 items-center gap-1 text-xs text-faint-foreground">
          <span className="min-w-0 truncate font-mono" title={project.path}>
            {project.path}
          </span>
          <CopyButton text={project.path} label="Copy folder path" />
        </p>
      </div>
    </li>
  )
}

export function ProjectInfoCard({ projects }: UiCardProps) {
  const host = useModuleHost()
  const listed = useProjects()
  // The shell's records, for what the person gave each (its description, its repos), in the card's order.
  const shown = projects.flatMap(project => listed.filter(one => one.id === project.id))
  const key = shown.map(project => project.id).join(',')
  const { value: about, state } = usePolled<About>(
    async () => (shown.length === 0 ? NOTHING_READ : (await readAbout(host, shown.map(project => project.id))).about),
    NOTHING_READ,
    // A README changes seldom: read again every few minutes.
    5 * 60_000,
    [key],
    { remember: `projects:about:${key}`, stored: true },
  )
  // A `du` over each project's checkouts, measured again every 10 minutes on the server: asked as seldom.
  const { value: checkouts } = usePolled<Record<string, Checkouts>>(
    async () => (shown.length === 0 ? NO_CHECKOUTS : (await readCheckouts(host, shown.map(project => project.id))).checkouts),
    NO_CHECKOUTS,
    10 * 60_000,
    [key],
    { remember: `projects:checkouts:${key}`, stored: true },
  )
  // Until it is read, or where it cannot be, "Write one" is offered: Settings says if the person may not.
  const rights = useLoaded<{ mayChange: boolean } | undefined>(() => readIdentityRights(host).catch(() => undefined), undefined, [])
  const mayChange = rights?.mayChange !== false
  // No project yet: "Add your first project" stands in "Waiting on human".
  if (shown.length === 0) return null
  return (
    <PanelGroup bare title={shown.length === 1 ? 'Project' : 'Projects'} count={shown.length > 1 ? shown.length : undefined}>
      {/* Past about five projects the list scrolls, so the cards beside and under it stay where they are. */}
      <Panel aria-label="Projects" className="max-h-[36rem] overflow-y-auto">
        {shown.map(project => (
          <ProjectRow key={project.id} project={project} read={about[project.id]} known={state !== 'unknown'} mayChange={mayChange} checkouts={checkouts[project.id]} />
        ))}
      </Panel>
    </PanelGroup>
  )
}
