import { useMemo, useState } from 'react'
import { Plus, Search } from 'lucide-react'
import { Badge, Button, Empty, inPlace, FilterChips, Input, Page, RowShapes, Slot, formatRelative, runsAgain, useAction, usePolled, useModuleHost, type UiProject } from '@openagt/ui/module'
import { designsClient } from './lib/client.js'
import { firstPage, madeOf, statusWords } from '../src/design.js'
import { MiniDesign } from './MiniDesign.js'
import { GONE_SESSION, filterDesigns, projectDesigns, statusCounts, type ProjectDesign, type SessionNames, type StatusFilter } from './lib/list.js'
import { designPath } from './lib/route.js'
import { askedWords, statusTone } from './lib/words.js'

/** What the page read: every project's designs, the names of their sessions, and the projects that could not be read. */
interface Read {
  designs: ProjectDesign[]
  sessions: SessionNames
  errors: { projectName: string; error: string }[]
}

const NONE: Read = { designs: [], sessions: {}, errors: [] }

/** Every design of the picked project, or of every project: a card each, filtered by where it stands, and searched. */
export function DesignsPage({ projects }: { projects: UiProject[] }) {
  const host = useModuleHost()
  const key = projects.map(project => project.id).join(',')
  const { value: read, state } = usePolled<Read>(
    async () => {
      const each = await Promise.all(projects.map(async project => ({ project, read: await projectDesigns(host, project) })))
      return {
        designs: each.flatMap(({ read }) => read.designs).sort((a, b) => madeOf(b).localeCompare(madeOf(a)) || b.folder.localeCompare(a.folder)),
        sessions: Object.assign({}, ...each.map(({ read }) => read.sessions)),
        errors: each.flatMap(({ project, read }) => (read.error !== undefined ? [{ projectName: project.name, error: read.error }] : [])),
      }
    },
    NONE,
    10_000,
    [key],
    { remember: `designs:page:${key}`, stored: true },
    runsAgain(undefined),
  )
  const [status, setStatus] = useState<StatusFilter>(null)
  const [search, setSearch] = useState('')
  const counts = useMemo(() => statusCounts(read.designs), [read.designs])
  const shown = filterDesigns(read.designs, status, search, read.sessions)
  const only = projects.length === 1 ? projects[0] : undefined
  // New design: an empty one, opened at once, where its first board is chosen.
  const starting = useAction()
  const startDesign = (project: UiProject) =>
    starting.run(async () => {
      const made = await designsClient(host).create(project.id, {})
      if (made.ok) host.openPage('designs', designPath(made.folder), project.id)
      return made
    }, 'Could not start a design')

  return (
    <Page
      title="Designs"
      description={
        <>The mocks and designs agents made for {only ? only.name : 'your projects'}, each with options to pick from. Everyone on this OpenAgent sees the same ones.</>
      }
      actions={
        only && (
          <Button disabled={starting.busy} onClick={() => void startDesign(only)}>
            <Plus aria-hidden className="size-4" />
            New design
          </Button>
        )
      }
      // With no design there is nothing to filter nor to search; while they are read, its room is kept.
      bar={(state === 'unknown' || read.designs.length > 0) && (
        <div className="flex flex-wrap items-center justify-between gap-2">
          <FilterChips
            chips={[
              { value: 'open', label: 'Open', count: counts.open },
              { value: 'picked', label: 'Picked', count: counts.picked },
              { value: 'built', label: 'Built', count: counts.built },
            ]}
            total={read.designs.length}
            picked={status}
            onPick={setStatus}
          />
          <div className="relative w-56 max-md:w-full">
            <Search aria-hidden className="pointer-events-none absolute top-1/2 left-2.5 size-3.5 -translate-y-1/2 text-muted-foreground" />
            <Input type="search" value={search} onChange={event => setSearch(event.target.value)} placeholder="Search designs" aria-label="Search designs" className="h-8 pl-8" />
          </div>
        </div>
      )}
    >
      {starting.error && (
        <p role="alert" className="mb-3 text-sm text-danger">
          {starting.error}
        </p>
      )}
      {read.errors.map(({ projectName, error }) => (
        <p key={projectName} role="alert" className="mb-3 text-sm text-danger">
          Could not read the designs of {projectName}: {error}
        </p>
      ))}
      <Slot of={{ state, value: read }} shape={<RowShapes rows={3} />}>
        {() =>
          read.designs.length === 0 ? (
            // Not read is not none: what could not be read is said above.
            read.errors.length === 0 && <Empty title="No design yet.">Ask an agent for a mock: it makes one here, with a few options to pick from.</Empty>
          ) : shown.length === 0 ? (
            <Empty title="No design matches." action={<Button variant="outline" size="sm" onClick={() => (setStatus(null), setSearch(''))}>Show all</Button>} />
          ) : (
            <ul className="grid grid-cols-3 gap-4 max-lg:grid-cols-2 max-md:grid-cols-1">
              {shown.map(design => (
                <li key={`${design.projectId}/${design.folder}`}>
                  <DesignCard design={design} sessions={read.sessions} named={projects.length > 1} />
                </li>
              ))}
            </ul>
          )
        }
      </Slot>
    </Page>
  )
}

/** One design's card: its boards drawn small, its title and where it stands, who asked and when, and the session that made it. */
function DesignCard({ design, sessions, named }: { design: ProjectDesign; sessions: SessionNames; /** Several projects show: the card says its own. */ named: boolean }) {
  const host = useModuleHost()
  const path = designPath(design.folder)
  const open = inPlace(() => host.openPage('designs', path, design.projectId))
  const made = design.design
  const session = made?.session
  const asked = askedWords(made?.asked)
  return (
    <a
      href={host.pageHref('designs', path, design.projectId)}
      onClick={open}
      className="focus-ring group flex h-full flex-col overflow-hidden rounded-lg bg-card shadow-sm ring-1 ring-hairline transition-shadow hover:shadow-md"
    >
      {made ? (
        <MiniDesign design={firstPage(made)} written={design.written} at={{ projectId: design.projectId, folder: design.folder }} className="h-36 border-b border-hairline" />
      ) : (
        <div className="flex h-36 items-center justify-center border-b border-hairline bg-muted px-4 text-center text-xs text-muted-foreground">{design.error}</div>
      )}
      <div className="flex min-w-0 flex-col gap-1 p-3">
        <div className="flex min-w-0 items-center justify-between gap-2">
          <span className="truncate text-sm font-medium">{made?.title ?? design.folder}</span>
          {made && <Badge tone={statusTone(made)}>{statusWords(made)}</Badge>}
        </div>
        <p className="truncate text-xs text-muted-foreground">
          {[asked && `Asked by ${asked}`, made?.made && formatRelative(made.made), named && design.projectName].filter(Boolean).join(' · ') || design.folder}
        </p>
        {session !== undefined && (
          <p className="truncate text-xs text-muted-foreground">
            {session in sessions ? (
              <>
                From the session <span className="text-foreground">{sessions[session]}</span>
              </>
            ) : (
              `From ${GONE_SESSION}`
            )}
          </p>
        )}
        {design.comments && (
          <p className="truncate text-xs text-muted-foreground">
            {`${design.comments.all} comment${design.comments.all === 1 ? '' : 's'}`}
            {design.comments.owed > 0 && <span className="font-medium text-warning">{` · ${design.comments.owed} owed an answer`}</span>}
          </p>
        )}
      </div>
    </a>
  )
}
