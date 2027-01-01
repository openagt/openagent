import { Fragment, useRef, useState, type FormEvent, type ReactNode } from 'react'
import { Check, CheckCircle2, CircleAlert, GraduationCap } from 'lucide-react'
import {
  Linked,
  AlertDialog,
  BACKDROP_CLASS,
  Button,
  Commit,
  ConfirmDialog,
  DIALOG_POPUP_CLASS,
  DIALOG_PRESSES_CLASS,
  Facts,
  Input,
  SavedSwitch,
  Section,
  Segmented,
  SettingsItem,
  SettingsItems,
  SettingsRowShapes,
  SettingsSection,
  Slot,
  Textarea,
  cn,
  formatRelative,
  inPlace,
  isUnreachable,
  useAction,
  useModuleHost,
  usePolled,
  useProjectLabel,
  type UiProject,
  type UiSettingsProps,
} from '@openagt/ui/module'
import { inWords } from './in-words.js'
import { readInstalled, readProjectSkills, readStanding, sendInstall, sendRemove, sendSwitch, sendUpdate, SKILLS_SETTINGS, type ListedSkill, type SkillStanding } from './calls.js'

// Settings › Skills (#2847, in Settings since #2917): the skills installed on this computer, which
// every run of every project can get. A skill is installed from the address of its `SKILL.md` or its
// folder on GitHub, or pasted; installing asks whether every agent gets it by default, which its
// row's switch changes after. A project can differ, in its own Skills tab (`ProjectSkillsSettings.tsx`),
// and the row names the ones that do (#3062). A profile and a session turn each one on or off over
// that, in the gear's Skills line. A project's own skills are not listed here (#2884): that line
// lists them, in the project. A row only says which projects have a skill of its name, which their
// runs get instead.

/** How often the entry reads again: a skill installed from another device, or a project's own of its name, shows within this. */
const EVERY_MS = 15_000

/** How often a row asks again where its skill stands on its branch, which the server reads from GitHub every ten minutes at most. */
const STANDING_EVERY_MS = 60_000

export function SkillsSettings({ projects }: UiSettingsProps) {
  const host = useModuleHost()
  const installed = usePolled<ListedSkill[] | undefined>(() => readInstalled(host).then(answer => answer.skills), undefined, EVERY_MS, [], { remember: 'skills:installed' })
  const updatingAll = useAction()
  // What the last "Update all" did (#3096), until the next press.
  const [updatedAll, setUpdatedAll] = useState<UpdatedAll>()
  // The ones copied from an address: a pasted one has nowhere to update from.
  const updatable = (installed.value ?? []).filter(skill => skill.source !== undefined).map(skill => skill.name)
  const updateAll = () =>
    void updatingAll.run(async () => {
      setUpdatedAll(undefined)
      const done: UpdatedAll = { changed: 0, same: 0, failed: [] }
      // One after the other: each update writes the list of installed skills anew.
      for (const name of updatable) {
        const answer = await sendUpdate(host, name).catch((error: unknown) => ({ ok: false as const, error: error instanceof Error ? error.message : 'Something went wrong.' }))
        if (!answer.ok) done.failed.push({ name, error: answer.error })
        else if (answer.changed) done.changed++
        else done.same++
      }
      setUpdatedAll(done)
      await installed.reload()
    })
  return (
    <SettingsSection description="What a coding agent reads to know how to do something. A run gets the skills installed here that are on for it, and the ones in its project’s repository. “Every agent” switches a skill for every project; a project can differ, in its own Skills tab.">
      {/* Over the list, so adding one takes no scrolling past the skills there are (#2957). */}
      <InstallForm again={installed.reload} />
      <Section
        title="Installed"
        {...(installed.value !== undefined && installed.value.length > 0 ? { count: installed.value.length } : {})}
        // With one skill to update, its row's Update is the same press.
        {...(updatable.length > 1 ? { action: <Button size="sm" variant="outline" loading={updatingAll.busy} onClick={updateAll}>{updatingAll.busy ? 'Updating…' : 'Update all'}</Button> } : {})}
      >
        {updatedAll && <UpdatedAllSaid {...updatedAll} />}
        {updatingAll.error && <div className="mb-2 text-right text-xs"><NotUpdated><Linked text={updatingAll.error} /></NotUpdated></div>}
        <Slot of={installed} shape={<SettingsRowShapes rows={2} />}>
          {skills => (skills === undefined ? null : <InstalledList skills={skills} projects={projects} again={installed.reload} />)}
        </Slot>
      </Section>
    </SettingsSection>
  )
}

/** What "Update all" did: how many skills it brought something new to, how many had nothing new, and the ones that could not be updated, each with why. */
interface UpdatedAll {
  changed: number
  same: number
  failed: { name: string; error: string }[]
}

function UpdatedAllSaid({ changed, same, failed }: UpdatedAll) {
  const upToDate = `${same} already up to date`
  return (
    // Under the button that was pressed (#3123), at the section's right.
    <div className="mb-2 space-y-1 text-right text-xs">
      {changed + same > 0 && (
        // The check of "✓ Saved" (#3215).
        <p role="status" className="text-muted-foreground">
          <Check className="mr-1 inline size-3.5 align-text-bottom text-success" aria-hidden />
          {/* What is new stands out, the rest stays gray beside it (#3236). */}
          {changed > 0 ? <><span className="text-foreground">{`${changed} updated`}</span>{same > 0 && ` (${upToDate})`}</> : upToDate}
        </p>
      )}
      {failed.map(({ name, error }) => (
        <NotUpdated key={name}>{`${name}: ${error}`}</NotUpdated>
      ))}
    </div>
  )
}

/** Why "Update all" could not update something. */
function NotUpdated({ children }: { children: ReactNode }) {
  return (
    <p role="alert" className="text-danger">
      <CircleAlert className="mr-1 inline size-3.5 align-text-bottom" aria-hidden />
      {children}
    </p>
  )
}

/** The installed skills, a row each: what it says of itself, where it came from and where that stands on its branch, the projects where its switch differs, the ones that have their own of its name, its default switch, Update and Remove. */
function InstalledList({ skills, projects, again }: { skills: ListedSkill[]; projects: UiProject[]; again: () => Promise<void> }) {
  const host = useModuleHost()
  // Each project with the names of its own skills: one that cannot be read has none to say, and takes nothing from the others.
  const { value: own } = usePolled<{ project: string; names: string[] }[]>(
    skills.length === 0 ? null : () => Promise.all(projects.map(async ({ id, name }) => ({
      project: name,
      names: await readProjectSkills(host, id).then(answer => answer.names, (error: unknown) => {
        if (isUnreachable(error)) throw error
        return []
      }),
    }))),
    [],
    EVERY_MS,
    [skills.length === 0, projects.map(project => project.id).join(' ')],
    { remember: 'skills:own' },
  )
  if (skills.length === 0) return <p className="text-sm text-muted-foreground">No skill is added yet. Add one from its address on GitHub, or paste its SKILL.md.</p>
  return (
    <SettingsItems aria-label="Installed skills">
      {skills.map(skill => (
        <InstalledRow key={skill.name} skill={skill} differs={projects.filter(({ id }) => skill.differs.includes(id))} own={own.filter(({ names }) => names.includes(skill.name)).map(({ project }) => project)} again={again} />
      ))}
    </SettingsItems>
  )
}

/**
 * `differs`: the projects that have it the other way than its switch says. `own`: the projects whose
 * repository has a skill of this name, by their names: their runs get that one, which neither the
 * switch nor Update changes.
 */
function InstalledRow({ skill, differs, own, again }: { skill: ListedSkill; differs: readonly UiProject[]; own: readonly string[]; again: () => Promise<void> }) {
  const host = useModuleHost()
  const switching = useAction()
  const updating = useAction()
  // What the last Update said when it brought nothing new (#2920): what the skill is up to date with, until the next press.
  const [upToDate, setUpToDate] = useState<string>()
  const { source } = skill
  const stands = `skills:standing:${source?.address}:${source?.commit}`
  // Nothing until GitHub answered, and where it cannot be read: the commit is then its short hash alone.
  const { value: standing } = usePolled<SkillStanding | null>(source ? () => readStanding(host, skill.name) : null, null, STANDING_EVERY_MS, [stands], { remember: stands })
  const facts = [
    // Wraps where it is longer than the line (a phone), so the commit at its end is never cut off.
    source ? { fact: <From source={source} standing={standing} />, className: 'whitespace-normal' } : 'Pasted',
    <>
      {standing?.newest && <CheckCircle2 role="img" aria-label={`Up to date with ${standing.branch}`} className="mr-1 inline size-3.5 align-text-bottom text-success" />}
      {`${source ? 'Updated' : 'Added'} ${formatRelative(skill.at)}`}
    </>,
    ...(differs.length > 0 ? [{ fact: <Differs on={!skill.on} projects={differs} />, className: 'whitespace-normal' }] : []),
    ...(own.length > 0 ? [{ fact: `${inWords(own)} ${own.length === 1 ? 'uses its own copy' : 'use their own copies'}`, className: 'whitespace-normal' }] : []),
    // Said in words only where no check says it: for a tag, or where GitHub does not say where the commit stands.
    ...(upToDate !== undefined && !standing?.newest ? [`Already up to date with ${upToDate}`] : []),
    ...(updating.error ? [{ fact: updating.error, className: 'text-danger' }] : []),
    ...(switching.error ? [{ fact: switching.error, className: 'text-danger' }] : []),
  ]
  return (
    <SettingsItem
      icon={GraduationCap}
      title={skill.name}
      detail={
        <span className="block space-y-1 whitespace-normal">
          <span className="block">{skill.description}</span>
          <Facts facts={facts} />
        </span>
      }
      end={
        <label className="flex items-center gap-2">
          <span>Every agent</span>
          <SavedSwitch
            checked={skill.on}
            disabled={switching.busy}
            aria-label={`${skill.name}: every agent gets it by default`}
            onSwitch={on => switching.run(async () => {
              const answer = await sendSwitch(host, skill.name, on)
              await again()
              return answer
            })}
          />
        </label>
      }
      actions={
        <span className="flex items-center gap-2">
          {source && (
            <Button size="sm" variant="secondary" loading={updating.busy} onClick={() => void updating.run(async () => {
              setUpToDate(undefined)
              const answer = await sendUpdate(host, skill.name)
              if (answer.ok && !answer.changed) setUpToDate(answer.ref)
              await again()
              return answer
            })}>
              {updating.busy ? 'Updating…' : standing?.branch !== undefined && !standing.newest ? `Update to ${standing.branch}` : 'Update'}
            </Button>
          )}
          <ConfirmDialog
            trigger={<Button size="sm" variant="secondary">Remove</Button>}
            title={`Remove ${skill.name}?`}
            body="No run gets it after this, whatever its agent profile or its session says. A run already going keeps it until it ends."
            confirmLabel="Remove"
            confirmBusyLabel="Removing…"
            onConfirm={async () => {
              const answer = await sendRemove(host, skill.name)
              await again()
              return answer
            }}
          />
        </span>
      }
    />
  )
}

/** The projects that have a skill the other way than every project, each a link to its Skills tab: "On in alpha, beta". */
function Differs({ on, projects }: { on: boolean; projects: readonly UiProject[] }) {
  const host = useModuleHost()
  const label = useProjectLabel()
  return (
    <>
      {on ? 'On in ' : 'Off in '}
      {projects.map(({ id, name }, at) => (
        <Fragment key={id}>
          {at > 0 && ', '}
          <a href={host.settingsHref(SKILLS_SETTINGS, id)} onClick={inPlace(() => host.openSettings(SKILLS_SETTINGS, id))} className="underline underline-offset-2 hover:text-foreground">
            {label(id, name)}
          </a>
        </Fragment>
      ))}
    </>
  )
}

/** Where a skill came from, at which commit and where that stands, each linked to its page on GitHub: "From brillout/skills/style at 5452b7b (main~1)". */
function From({ source, standing }: { source: { address: string; commit: string }; standing: SkillStanding | null }) {
  const repo = GITHUB_ADDRESS.exec(source.address.trim())?.[1]
  const page = repo !== undefined ? `https://github.com/${repo}` : undefined
  // The branch, or the tag its address names.
  const ref = standing?.branch ?? standing?.name
  return (
    <>
      {'From '}
      {page !== undefined ? (
        <a href={source.address.trim()} target="_blank" rel="noreferrer" className="underline underline-offset-2 hover:text-foreground">
          {sourceSaid(source.address)}
        </a>
      ) : (
        source.address
      )}
      {' at '}
      <Commit id={source.commit} url={page && `${page}/commit/${source.commit}`} name={standing?.name} branchUrl={page && ref && `${page}/commits/${ref}`} />
    </>
  )
}

/** A skill's address on GitHub: its repository (`owner/repo`), and its path there. */
const GITHUB_ADDRESS = /^https:\/\/(?:www\.)?github\.com\/([^/]+\/[^/]+)(?:\/(?:blob|tree)\/[^/]+(?:\/(.*))?)?\/?$/

/** Where a skill came from, in a few words: `owner/repo/path` of its GitHub address, else the address. */
export function sourceSaid(address: string): string {
  const match = GITHUB_ADDRESS.exec(address.trim())
  if (!match) return address
  const path = (match[2] ?? '').replace(/\/?SKILL\.md$/, '')
  return path ? `${match[1]}/${path}` : match[1]!
}

/** Installing: an address or a pasted `SKILL.md`, then the question whether every agent gets it by default. */
function InstallForm({ again }: { again: () => Promise<void> }) {
  const host = useModuleHost()
  const [how, setHow] = useState<'address' | 'text'>('address')
  const [address, setAddress] = useState('')
  const [text, setText] = useState('')
  const [asking, setAsking] = useState(false)
  const addressField = useRef<HTMLInputElement>(null)
  const textField = useRef<HTMLTextAreaElement>(null)
  const installing = useAction()
  const given = how === 'address' ? address.trim() : text.trim()
  const submit = (event: FormEvent) => {
    event.preventDefault()
    if (!given) return
    installing.reset()
    setAsking(true)
  }
  const install = (on: boolean) =>
    void installing.run(async () => {
      const answer = await sendInstall(host, how === 'address' ? { address, on } : { text, on })
      if (answer.ok) {
        setAddress('')
        setText('')
        setAsking(false)
        await again()
      }
      return answer
    })
  return (
    <form onSubmit={submit} aria-label="Add a skill" className="space-y-3 rounded-lg border border-border p-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h2 className="text-sm font-semibold">Add a skill</h2>
        <Segmented
          size="sm"
          label="Add from"
          value={how}
          onChange={setHow}
          options={[
            { value: 'address', label: 'From GitHub' },
            { value: 'text', label: 'Paste' },
          ]}
        />
      </div>
      {how === 'address' ? (
        <>
          <Input ref={addressField} aria-label="The address of its SKILL.md, or of its folder" value={address} onChange={event => setAddress(event.target.value)} placeholder="https://github.com/you/skills/blob/main/skills/style/SKILL.md" spellCheck={false} autoCapitalize="none" autoCorrect="off" />
        </>
      ) : (
        <>
          <label htmlFor="install-skill-text" className="block text-sm text-muted-foreground">
            Its SKILL.md, with a name and a description in its front matter.
          </label>
          <Textarea ref={textField} id="install-skill-text" value={text} onChange={event => setText(event.target.value)} rows={8} spellCheck={false} placeholder={'---\nname: style\ndescription: How to write for people. Read it before a long message.\n---\n'} className="font-mono text-xs" />
        </>
      )}
      <div className="flex justify-end">
        <Button type="submit" disabled={!given}>
          Add
        </Button>
      </div>
      <AlertDialog.Root open={asking} onOpenChange={open => !installing.busy && setAsking(open)}>
        <AlertDialog.Portal>
          <AlertDialog.Backdrop className={BACKDROP_CLASS} />
          {/* Once added, the field is empty and Add disabled, which takes no keyboard: the field has it, for the next skill. */}
          <AlertDialog.Popup data-overlay="question" finalFocus={given ? undefined : how === 'address' ? addressField : textField} className={cn(DIALOG_POPUP_CLASS, 'md:w-[min(28rem,calc(100vw-2rem))]')}>
            <AlertDialog.Title className="text-base font-semibold">Apply it to every agent by default?</AlertDialog.Title>
            <AlertDialog.Description className="mt-2 text-sm text-muted-foreground">
              Yes: every run gets it, unless its project, its agent profile or its session turns it off. No: no run gets it until a project, an agent profile or a session turns it on. The switch on its row changes this later.
            </AlertDialog.Description>
            {installing.error && <p role="alert" className="mt-2 text-xs text-danger"><Linked text={installing.error} /></p>}
            <div className={cn('mt-6 flex flex-wrap justify-end gap-2', DIALOG_PRESSES_CLASS)}>
              <AlertDialog.Close render={<Button variant="secondary" disabled={installing.busy}>Cancel</Button>} />
              <Button variant="outline" disabled={installing.busy} onClick={() => install(false)}>
                No, only where turned on
              </Button>
              <Button loading={installing.busy} onClick={() => install(true)}>
                {installing.busy ? 'Adding…' : 'Yes, every agent'}
              </Button>
            </div>
          </AlertDialog.Popup>
        </AlertDialog.Portal>
      </AlertDialog.Root>
    </form>
  )
}
