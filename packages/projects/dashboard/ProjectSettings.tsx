import { useEffect, useMemo, useRef, useState } from 'react'
import { Cloud, FolderGit2, Plus, Search, Trash2, X } from 'lucide-react'
import { CodeWords,
  Button,
  cn,
  Combobox,
  FocusHome,
  Input,
  MENU_BODY_CLASS,
  MENU_ITEM_CLASS,
  MENU_POPUP_CLASS,
  MenuMark,
  PICKER_SEARCH_CLASS,
  projectsChanged,
  SavedMark,
  ScrollArea,
  Section,
  SettingsItem,
  SettingsItems,
  SettingsRow,
  SettingsSection,
  Textarea,
  useAction,
  useLoaded,
  useModuleHost,
  usePickerSearch,
  usePopupPosition,
  useProjectColor,
  useProjects,
  useSaved,
  type ProjectSummary,
  type SaveOutcome,
  type UiSettingsProps,
} from '@openagt/ui/module'
import { RemoveProjectDialog } from './RemoveProjectDialog.js'
import { PROJECT_COLORS, PROJECT_DESCRIPTION_MAX, PROJECT_LABEL_MAX, PROJECT_REPOS_MAX, projectColorOf, projectInitials } from '@openagt/plugins/browser'
import type { ProjectColor } from '@openagt/plugins'
import type { ProjectIdentity } from '../src/list.js'
import { typedRepository } from '@openagt/git/repository-address'
import type { FoundPicture } from '../src/find-picture.js'
import { changeIdentity, findPictures, readAbout, readIdentityRights } from './calls.js'
import { REPOS_SHOWN, useWhere } from './ProjectPicker.js'

// Settings › Project › General (the approved mock "Project settings: name, logo, repos"): what the
// person gives a project, `projects`'s entry about each project (`PROJECT_SETTINGS`). Its
// name, in place of its repository's; its mark, a colour or a picture of theirs; and its repos
// (Rom: "1 project can have multiple repos"): the project's own folder first, where the agent
// starts, then the repos added beside it, a copy of each in every session of the project, as a
// repo ticked under the launcher's box. Each change is saved as it is made, which its row then says, and the shell's list
// of projects is read again, so the sidebar shows it at once. On a computer shared by a team only
// an owner changes it; a teammate sees it.

/** The longest side of a picture, as it is kept: the browser draws the picked file this big before it is sent. */
export const LOGO_SIZE = 96

/** The colour a project's mark is drawn on, and its letters with no picture: the shell's rail draws them the same way. */
export const colorOf = projectColorOf
export const initialsOf = projectInitials

/** A repo's address as its row says it: its owner and name (`vikejs/vike`), the host left to the line under it. */
export function repoName(address: string): string {
  return address.split('/').slice(1).join('/') || address
}

/**
 * An SVG given the size its `viewBox` says, its longer side {@link SVG_SIZE}: one with only a
 * `viewBox` (OpenAgent's own logo) is taken by the browser as 300 by 150, and cut off-centre.
 */
export async function sizedSvg(file: Blob): Promise<Blob> {
  const document = new DOMParser().parseFromString(await file.text(), 'image/svg+xml')
  const svg = document.documentElement
  const [, , width, height] = (svg.getAttribute('viewBox') ?? '').trim().split(/[\s,]+/).map(Number)
  if (!width || !height || width <= 0 || height <= 0) return file
  const scale = SVG_SIZE / Math.max(width, height)
  svg.setAttribute('width', String(Math.round(width * scale)))
  svg.setAttribute('height', String(Math.round(height * scale)))
  return new Blob([new XMLSerializer().serializeToString(document)], { type: 'image/svg+xml' })
}

/** The longer side an SVG is drawn at before it goes into the square: twice the square, so it is sharp. */
const SVG_SIZE = LOGO_SIZE * 2

/** A picture as the browser draws it: a bitmap, or for an SVG (which is none) an image element. */
async function imageOf(file: Blob): Promise<{ source: CanvasImageSource; width: number; height: number; close: () => void }> {
  if (file.type !== 'image/svg+xml') {
    const bitmap = await createImageBitmap(file)
    return { source: bitmap, width: bitmap.width, height: bitmap.height, close: () => bitmap.close() }
  }
  const url = URL.createObjectURL(await sizedSvg(file))
  try {
    const image = new Image()
    image.src = url
    await image.decode()
    return { source: image, width: image.naturalWidth || SVG_SIZE, height: image.naturalHeight || SVG_SIZE, close: () => URL.revokeObjectURL(url) }
  } catch (failed) {
    URL.revokeObjectURL(url)
    throw failed
  }
}

/**
 * A picture as a project keeps it: drawn into a {@link LOGO_SIZE} square, its middle kept where it
 * is not square, as a WebP, or a PNG where the browser writes no WebP; and whether it was about square.
 */
async function drawn(file: Blob): Promise<{ logo: string; square: boolean }> {
  const image = await imageOf(file)
  const canvas = document.createElement('canvas')
  canvas.width = LOGO_SIZE
  canvas.height = LOGO_SIZE
  const side = Math.min(image.width, image.height)
  const context = canvas.getContext('2d')
  if (!context) throw new Error('This browser cannot draw the picture.')
  // The source square drawn: the picture's middle where it is not square.
  const from = { x: (image.width - side) / 2, y: (image.height - side) / 2, side }
  context.drawImage(image.source, from.x, from.y, from.side, from.side, 0, 0, LOGO_SIZE, LOGO_SIZE)
  // A mark with nothing behind it: its own empty room around it differs from one file to the next (OpenAgent's
  // logo.svg has some, vike's hammer none), so it is cut to what shows and drawn the same size every time,
  // a small margin round it, as Discord shows each (his notes, 12-02). A picture with a background fills the square.
  const shape = seeThrough(context)
  if (shape) {
    const scale = from.side / LOGO_SIZE
    const inset = Math.round(LOGO_SIZE * LOGO_MARGIN)
    context.clearRect(0, 0, LOGO_SIZE, LOGO_SIZE)
    context.drawImage(image.source, from.x + shape.x * scale, from.y + shape.y * scale, shape.side * scale, shape.side * scale, inset, inset, LOGO_SIZE - 2 * inset, LOGO_SIZE - 2 * inset)
  }
  image.close()
  const webp = canvas.toDataURL('image/webp', 0.9)
  return { logo: webp.startsWith('data:image/webp') ? webp : canvas.toDataURL('image/png'), square: Math.max(image.width, image.height) / side <= SQUARE_ENOUGH }
}

/** The margin round a mark with nothing behind it, of the square's side on each side. */
const LOGO_MARGIN = 0.08

/**
 * For a picture drawn into the square with nothing behind it (a quarter of its edge or more see-through):
 * the square round what shows of it, in the square's pixels, its middle on the shape's. None for one with a background.
 */
function seeThrough(context: CanvasRenderingContext2D): { x: number; y: number; side: number } | undefined {
  const { data } = context.getImageData(0, 0, LOGO_SIZE, LOGO_SIZE)
  const shows = (at: number) => data[at * 4 + 3]! >= 200
  let edge = 0
  let clear = 0
  let left = LOGO_SIZE
  let top = LOGO_SIZE
  let right = -1
  let bottom = -1
  for (let at = 0; at < LOGO_SIZE * LOGO_SIZE; at++) {
    const x = at % LOGO_SIZE
    const y = Math.floor(at / LOGO_SIZE)
    if (x === 0 || y === 0 || x === LOGO_SIZE - 1 || y === LOGO_SIZE - 1) {
      edge++
      if (!shows(at)) clear++
    }
    // What shows at all, a faint shadow too: the shape's edge.
    if (data[at * 4 + 3]! > 16) {
      left = Math.min(left, x)
      right = Math.max(right, x)
      top = Math.min(top, y)
      bottom = Math.max(bottom, y)
    }
  }
  if (clear * 4 < edge || right < 0) return undefined
  const side = Math.max(right - left + 1, bottom - top + 1)
  return { x: (left + right + 1) / 2 - side / 2, y: (top + bottom + 1) / 2 - side / 2, side }
}

/** How much longer than wide a found picture may be and still be taken before the next: a wordmark is cut by the square. */
const SQUARE_ENOUGH = 1.25

/** A picked file as a project keeps its picture (see {@link drawn}). */
export async function pictureOf(file: Blob): Promise<string> {
  return (await drawn(file)).logo
}

/** Of the pictures found, best first, the first the browser draws that is about square, else the first it draws at all. */
export async function firstPicture(pictures: FoundPicture[]): Promise<{ logo: string; from: string } | undefined> {
  let fallback: { logo: string; from: string } | undefined
  for (const picture of pictures) {
    const bytes = Uint8Array.from(atob(picture.data), char => char.charCodeAt(0))
    const made = await drawn(new Blob([bytes], { type: picture.type })).catch(() => undefined)
    if (!made) continue
    if (made.square) return { logo: made.logo, from: picture.from }
    fallback ??= { logo: made.logo, from: picture.from }
  }
  return fallback
}

/** A project's mark as Settings previews it, as the rail draws it: its picture alone, or its letters on its colour. */
function Mark({ name, color, logo }: { name: string; color: string; logo: string | undefined }) {
  return (
    <span aria-hidden className="flex size-16 shrink-0 items-center justify-center overflow-hidden rounded-lg text-xl font-semibold text-white" style={logo ? undefined : { background: color }}>
      {logo ? <img src={logo} alt="" className="size-full object-cover" /> : initialsOf(name)}
    </span>
  )
}

/** The entry: drawn for the project picked in Settings (with every project picked, Settings asks for one). */
export function ProjectSettings({ projects }: UiSettingsProps) {
  const listed = useProjects()
  const project = listed.find(one => one.id === projects[0]?.id)
  if (!project) return null
  return <ProjectIdentityForm key={project.id} project={project} />
}

/** What the person changed and saved, shown until the shell's list has it. */
type Saved = { label?: string | undefined; description?: string | undefined; color?: ProjectColor | undefined; logo?: string | undefined; repos?: string[] | undefined }

function ProjectIdentityForm({ project: listed }: { project: ProjectSummary }) {
  const host = useModuleHost()
  // Until it is read, or where it cannot be, the presses are there: the server refuses a teammate's change itself.
  const rights = useLoaded<{ mayChange: boolean } | undefined>(() => readIdentityRights(host).catch(() => undefined), undefined, [])
  const mayChange = rights?.mayChange !== false
  // What was just saved, over the list's record until the list is read again with it.
  const [saved, setSaved] = useState<Saved>({})
  useEffect(() => setSaved({}), [listed])
  const project = { ...listed, ...saved }
  const [typed, setTyped] = useState<string | undefined>()
  const naming = useAction()
  const named = useSaved()
  const [typedDescription, setTypedDescription] = useState<string | undefined>()
  const describing = useAction()
  const described = useSaved()
  // What the Projects card says with no description written: the project's README, shown as the field's placeholder.
  const read = useLoaded(() => readAbout(host, [listed.id]).then(answer => answer.about[listed.id], () => undefined), undefined, [listed.id])
  const marking = useAction()
  const finding = useAction()
  const pictureError = marking.error ?? finding.error
  const marked = useSaved()
  // Where the picture "Automatically find" put came from, said under the row; gone with the next change of it.
  const [found, setFound] = useState<string | undefined>()
  const listing = useAction()
  const file = useRef<HTMLInputElement>(null)
  // Remove project's question, asked over Settings (his pick, 11-28: at the foot of General, as the project's menu has it).
  const [removing, setRemoving] = useState(false)
  const name = project.label ?? project.name
  const color = useProjectColor(project)

  /** Save the change `make` gives, and show it at once: the shell reads its list again behind it. */
  const saveMade = async (action: ReturnType<typeof useAction>, make: () => Promise<{ change: ProjectIdentity; shown: Saved } | { ok: false; error: string }>, fallback: string): Promise<SaveOutcome> => {
    let shown: Saved = {}
    const outcome = await action.run(async () => {
      const made = await make()
      if ('ok' in made) return made
      shown = made.shown
      return changeIdentity(host, listed.id, made.change)
    }, fallback)
    if (!outcome.ok) return outcome
    setSaved(was => ({ ...was, ...shown }))
    projectsChanged({ changed: listed.id })
    return outcome
  }
  const save = (action: ReturnType<typeof useAction>, change: ProjectIdentity, shown: Saved, fallback: string) => saveMade(action, async () => ({ change, shown }), fallback)
  const label = typed ?? project.label ?? ''
  const changedName = label.trim() !== (project.label ?? '')
  const saveName = () =>
    void named.confirm(save(naming, { label: label.trim() || null }, { label: label.trim() || undefined }, 'Could not save the name.')).then(({ ok }) => {
      if (ok) setTyped(undefined)
    })
  const description = typedDescription ?? project.description ?? ''
  const changedDescription = description.trim() !== (project.description ?? '')
  const saveDescription = () =>
    void described.confirm(save(describing, { description: description.trim() || null }, { description: description.trim() || undefined }, 'Could not save the description.')).then(({ ok }) => {
      if (ok) setTypedDescription(undefined)
    })
  const pickColor = (picked: ProjectColor) => void marked.confirm(save(marking, { color: picked }, { color: picked }, 'Could not save the colour.'))
  const upload = async (picked: File | undefined) => {
    if (!picked) return
    setFound(undefined)
    await marked.confirm(
      saveMade(
        marking,
        async () => {
          const logo = await pictureOf(picked).catch(() => undefined)
          return logo === undefined ? { ok: false, error: 'This browser cannot read that file as a picture.' } : { change: { logo }, shown: { logo } }
        },
        'Could not save the picture.',
      ),
    )
  }
  const removePicture = () => {
    setFound(undefined)
    void marked.confirm(save(marking, { logo: null }, { logo: undefined }, 'Could not remove the picture.'))
  }
  // The app's own icon in the project's folder, else its GitHub owner's picture (Rom's name, 12-02).
  const find = () => {
    setFound(undefined)
    marking.reset()
    let from: string | undefined
    const put = saveMade(
      finding,
      async () => {
        const picture = await firstPicture((await findPictures(host, listed.id)).pictures)
        if (!picture) return { ok: false, error: 'Found no icon in the project’s folder, and no picture of its owner on GitHub.' }
        from = picture.from
        return { change: { logo: picture.logo }, shown: { logo: picture.logo } }
      },
      'Could not find a picture.',
    )
    void marked.confirm(put).then(({ ok }) => ok && setFound(from))
  }
  const pictureBusy = marking.busy || finding.busy
  const repos = project.repos ?? []
  const setRepos = (next: string[]) => void save(listing, { repos: next }, { repos: next.length > 0 ? next : undefined }, 'Could not change the repos.')

  return (
    <SettingsSection description={mayChange ? 'How the project is shown, and the repos its sessions get.' : 'How the project is shown, and the repos its sessions get. Only an owner of this computer can change this.'}>
      <div className="flex items-center gap-4">
        <Mark name={name} color={color} logo={project.logo} />
        <div className="min-w-0">
          <p className="truncate text-base font-semibold">{name}</p>
          <p className="truncate text-xs text-faint-foreground">{project.remote ?? project.path}</p>
        </div>
      </div>
      <form
        onSubmit={event => {
          event.preventDefault()
          if (changedName && mayChange) saveName()
        }}
      >
        <SettingsRow
          label="Name"
          labelFor="project-name"
          saved={named.saved}
          description={`Leave empty to use the repo’s name, ${project.name}.`}
          control={
            <div className="flex items-center gap-2">
              <Input
                id="project-name"
                value={label}
                placeholder={project.name}
                maxLength={PROJECT_LABEL_MAX}
                disabled={!mayChange}
                // Not disabled while it is saved: that would drop the keyboard, which then goes to the page's first tab.
                readOnly={naming.busy}
                onChange={event => {
                  setTyped(event.target.value)
                  naming.reset()
                  named.reset()
                }}
                className="w-60 max-md:flex-1"
              />
              <Button type="submit" aria-disabled={!changedName || undefined} disabled={!mayChange} loading={naming.busy} className={cn('min-w-16', !changedName && 'opacity-50')}>
                {naming.busy ? 'Saving…' : 'Save'}
              </Button>
            </div>
          }
        />
        {naming.error && <p role="alert" className="mt-2 text-xs text-danger"><CodeWords text={naming.error} /></p>}
      </form>
      <form
        onSubmit={event => {
          event.preventDefault()
          if (changedDescription && mayChange) saveDescription()
        }}
      >
        <SettingsRow
          label="Description"
          labelFor="project-description"
          saved={described.saved}
          description={
            read ? `Shown on the Overview’s Projects card. Leave empty to use the one in ${read.from}.` : 'Shown on the Overview’s Projects card.'
          }
          stacked
          control={
            <div className="flex items-start gap-2">
              <Textarea
                id="project-description"
                value={description}
                placeholder={read?.text ?? 'What is this project?'}
                maxLength={PROJECT_DESCRIPTION_MAX}
                rows={3}
                disabled={!mayChange || describing.busy}
                onChange={event => {
                  setTypedDescription(event.target.value)
                  describing.reset()
                  described.reset()
                }}
                className="flex-1"
              />
              <Button type="submit" aria-disabled={!changedDescription || undefined} disabled={!mayChange} loading={describing.busy} className={cn('min-w-16', !changedDescription && 'opacity-50')}>
                {describing.busy ? 'Saving…' : 'Save'}
              </Button>
            </div>
          }
        />
        {describing.error && <p role="alert" className="mt-2 text-xs text-danger"><CodeWords text={describing.error} /></p>}
      </form>
      <div>
        <SettingsRow
          label="Logo"
          description={project.logo ? 'Remove the picture to show the project’s initials on a colour instead.' : 'The project’s initials on a colour, or a picture.'}
          stacked
          control={
            // As wide as what it holds, so the mark stands under it, not at the page's right.
            <div className="relative flex w-fit flex-wrap items-center gap-x-4 gap-y-3">
              {/* A picture is drawn alone (the rail's mark): its colour is kept for its letters, and picked again once it is removed. */}
              {!project.logo && (
              <div role="radiogroup" aria-label="Logo colour" className="flex items-center gap-1.5">
                {PROJECT_COLORS.map(one => (
                  <button
                    key={one}
                    type="button"
                    role="radio"
                    aria-checked={one === color}
                    aria-label={`Colour ${one}`}
                    disabled={!mayChange || pictureBusy}
                    onClick={() => pickColor(one)}
                    // On a phone a finger's square, not the row's 44-high press: eight of them fit its width.
                    className={cn('size-6 rounded-md outline-offset-2 transition-[outline-color] disabled:cursor-not-allowed max-md:size-9!', one === color ? 'outline-2 outline-foreground' : 'outline-2 outline-transparent pointer-fine:hover:outline-border')}
                    style={{ background: one }}
                  />
                ))}
              </div>
              )}
              <div className="flex items-center gap-2">
                <input ref={file} type="file" accept="image/*" className="hidden" aria-label="Picture file" onChange={event => void upload(event.target.files?.[0]).finally(() => (event.target.value = ''))} />
                <Button variant="secondary" disabled={!mayChange || finding.busy} loading={finding.busy} onClick={find}>
                  Automatically find
                </Button>
                <Button variant="secondary" disabled={!mayChange || finding.busy} loading={marking.busy} onClick={() => file.current?.click()}>
                  Upload picture
                </Button>
                {project.logo && (
                  <Button variant="secondary" disabled={!mayChange || pictureBusy} onClick={removePicture}>
                    Remove picture
                  </Button>
                )}
              </div>
              {marked.saved && <SavedMark under />}
            </div>
          }
        />
        {pictureError && <p role="alert" className="mt-2 text-xs text-danger"><CodeWords text={pictureError} /></p>}
        {found && !finding.error && <p className="mt-2 text-xs text-faint-foreground">{found.startsWith('github.com/') ? `Found its owner’s picture on GitHub (${found.slice('github.com/'.length)}).` : `Found ${found} in the project’s folder.`}</p>}
      </div>
      {/* A repo taken off or added hands the keyboard to the presses here, not to the page's first tab. */}
      <FocusHome>
      <Section title="Repos" className="relative">
        <p className="max-w-md text-xs text-faint-foreground">Every session of the project gets a copy of each of these repos.</p>
        {mayChange && repos.length < PROJECT_REPOS_MAX && (
          <div className="max-md:mt-2 md:absolute md:-top-0.5 md:right-0">
            <AddRepo own={listed.remote} added={repos} busy={listing.busy} onAdd={address => setRepos([...repos, address])} />
          </div>
        )}
        <div className="mt-6 max-md:mt-4">
          <SettingsItems aria-label="Repos">
            <SettingsItem
              icon={FolderGit2}
              title={
                <span className="flex min-w-0 items-center gap-2">
                  <span className="truncate">{listed.remote ? repoName(listed.remote) : listed.name}</span>
                  <span className="shrink-0 rounded-full border border-border px-1.5 text-xs leading-4 font-normal text-muted-foreground">agent starts here</span>
                </span>
              }
              detail={listed.path}
            />
            {repos.map(address => (
              <SettingsItem
                key={address}
                icon={Cloud}
                title={repoName(address)}
                detail={address}
                {...(mayChange
                  ? {
                      actions: (
                        <Button variant="ghost" size="icon-sm" className="-mr-1.5" aria-label={`Remove ${address}`} disabled={listing.busy} onClick={() => setRepos(repos.filter(one => one !== address))}>
                          <X className="size-4" aria-hidden />
                        </Button>
                      ),
                    }
                  : {})}
              />
            ))}
          </SettingsItems>
        </div>
        {listing.error && <p role="alert" className="mt-2 text-xs text-danger"><CodeWords text={listing.error} /></p>}
      </Section>
      </FocusHome>
      {/* Last and apart, under a hairline: the one press here that takes something away. */}
      <div className="border-t border-hairline pt-6">
        <SettingsRow
          label="Remove project"
          description={`Takes ${name} off the dashboard. Your files and commits stay.`}
          control={
            <Button variant="secondary" className="text-danger hover:text-danger" onClick={() => setRemoving(true)}>
              <Trash2 className="size-4" aria-hidden />
              Remove project…
            </Button>
          }
        />
        {removing && <RemoveProjectDialog on={{ projectId: listed.id }} onDone={() => setRemoving(false)} />}
      </div>
    </SettingsSection>
  )
}

/** A row of the Add repo menu: a repo a module offers by its address, or the address typed. */
interface Row {
  value: string
  address: string
  label: string
  detail: string
  /** The address typed, which no listed repo has. */
  typed?: true
}

type Group = { value: string; label?: string; items: Row[] }

/**
 * "+ Add repo": the repos the modules offer, as the launcher's pickers list them (`project.repos`:
 * the ones on this computer, and the ones the person's GitHub accounts reach), each by its address,
 * and an address pasted into the search. The project's own and the ones added already are not offered.
 */
function AddRepo({ own, added, busy, onAdd }: { own: string | undefined; added: readonly string[]; busy: boolean; onAdd: (address: string) => void }) {
  const search = usePickerSearch()
  const { open, typed } = search
  const position = usePopupPosition()
  const taken = useMemo(() => new Set([...(own !== undefined ? [own] : []), ...added]), [own, added])
  const where = useWhere(open, 0, new Set())
  const query = typed.trim().toLowerCase()
  const groups: Group[] = where
    .map(one => {
      const seen = new Set<string>()
      const rows = one.repos.flatMap((repo): Row[] => {
        const address = repo.address?.toLowerCase()
        if (address === undefined || taken.has(address) || seen.has(address)) return []
        seen.add(address)
        return [{ value: `${one.key}:${address}`, address, label: repo.label, detail: address }]
      })
      const matching = query ? rows.filter(row => `${row.label}\n${row.address}`.toLowerCase().includes(query)) : rows
      return { value: one.key, label: one.label, items: matching.slice(0, query ? 200 : REPOS_SHOWN) }
    })
    .filter(group => group.items.length > 0)
  const pasted = typedRepository(typed)?.address
  if (pasted !== undefined && !taken.has(pasted) && !groups.some(group => group.items.some(row => row.address === pasted))) groups.push({ value: 'typed', items: [{ value: `typed:${pasted}`, address: pasted, label: `Add ${pasted}`, detail: 'Cloned to this computer when a session needs it', typed: true }] })

  return (
    <Combobox.Root<Row>
      items={groups}
      filteredItems={groups}
      value={null}
      itemToStringLabel={row => row.label}
      autoHighlight
      {...search.root}
      onValueChange={row => {
        if (row) onAdd(row.address)
      }}
    >
      <Combobox.Trigger
        aria-label="Add repo"
        disabled={busy}
        {...search.trigger}
        render={
          <Button variant="secondary" size="sm" className="max-md:h-11">
            <Plus className="size-4" aria-hidden />
            Add repo
          </Button>
        }
      />
      <Combobox.Portal>
        <Combobox.Positioner {...position} sideOffset={6} align="end" className="z-50 outline-none">
          <Combobox.Popup data-overlay="picker" aria-label="Add repo" className={cn(MENU_POPUP_CLASS, 'w-[22rem] max-w-[var(--available-width)]')}>
            <div className={PICKER_SEARCH_CLASS}>
              <Search className="size-3.5 shrink-0 text-muted-foreground" aria-hidden />
              <Combobox.Input aria-label="Search repos" placeholder="Search, or paste a GitHub address" className="h-5 w-full min-w-0 bg-transparent text-sm outline-none placeholder:text-muted-foreground" />
            </div>
            <ScrollArea viewportClassName="max-h-[min(20rem,calc(var(--available-height)-5rem))]">
              <div className={MENU_BODY_CLASS}>
                <Combobox.Empty className="px-2 py-1.5 text-xs text-muted-foreground empty:hidden">
                  {query
                    ? where.some(one => one.loading)
                      ? ''
                      : 'No repo by that name. Paste its address to add it.'
                    : where.some(one => one.loading || one.unreached || one.hint)
                      ? ''
                      : 'No repos to list. Add a GitHub account in Settings › Accounts, or paste a repo’s address.'}
                </Combobox.Empty>
                <Combobox.List>
                  {(group: Group) => (
                    <Combobox.Group key={group.value} items={group.items}>
                      {group.label && <Combobox.GroupLabel className="px-2 pt-2 pb-1 text-xs font-normal text-muted-foreground">{group.label}</Combobox.GroupLabel>}
                      <Combobox.Collection>
                        {(row: Row) => (
                          <Combobox.Item key={row.value} value={row} className={MENU_ITEM_CLASS}>
                            <MenuMark>{row.typed ? <Plus className="size-3.5 text-muted-foreground" aria-hidden /> : <FolderGit2 className="size-3.5 text-muted-foreground" aria-hidden />}</MenuMark>
                            <span className="min-w-0 flex-1 leading-5">
                              <span className="block truncate">{row.label}</span>
                              <span data-line2 className="block truncate text-xs leading-4 text-muted-foreground">
                                {row.detail}
                              </span>
                            </span>
                          </Combobox.Item>
                        )}
                      </Combobox.Collection>
                    </Combobox.Group>
                  )}
                </Combobox.List>
                {where.map(one =>
                  one.loading ? (
                    <p key={one.key} role="status" className="px-2 py-1.5 text-xs text-muted-foreground">
                      {one.loadingWords}
                    </p>
                  ) : one.unreached || one.hint ? (
                    <p key={one.key} className="px-2 py-1.5 text-xs text-muted-foreground">
                      {one.unreached ?? one.hint}
                    </p>
                  ) : null,
                )}
              </div>
            </ScrollArea>
          </Combobox.Popup>
        </Combobox.Positioner>
      </Combobox.Portal>
    </Combobox.Root>
  )
}
