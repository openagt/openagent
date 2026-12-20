import { useRef, useState, type FormEvent } from 'react'
import { CheckCircle2, GraduationCap, SquareSlash } from 'lucide-react'
import {
  AlertDialog,
  BACKDROP_CLASS,
  Button,
  Commit,
  ConfirmDialog,
  DIALOG_POPUP_CLASS,
  DIALOG_PRESSES_CLASS,
  Facts,
  Input,
  Section,
  Segmented,
  SettingsItem,
  SettingsItems,
  SettingsRowShapes,
  SettingsSection,
  Slot,
  Switch,
  Textarea,
  cn,
  formatRelative,
  isUnreachable,
  useAction,
  useModuleHost,
  usePolled,
  type UiProject,
  type UiSettingsProps,
} from '@openagt/ui/module'
import { readInstalled, readSkills, readStanding, sendInstall, sendRemove, sendSwitch, sendUpdate, type InstalledSkill, type ProjectSkills, type SkillStanding } from './calls.js'

// Settings › Skills (#2847, in Settings since #2917): the skills installed on this computer, which
// every run of every project can get, and each project's own skills. A skill is installed from the
// address of its `SKILL.md` or its folder on GitHub, or pasted; installing asks whether every agent
// gets it by default, which its row's switch changes after. A profile and a session turn each one on
// or off over that, in the gear's Skills line. A project's own skills OpenAgent never changes: the
// entry lists them, and says where one takes the place of an installed skill of its name.

/** How often the entry reads again: a skill installed from another device, or committed to a project, shows within this. */
const EVERY_MS = 15_000

/** How often a row asks again where its skill stands on its branch, which the server reads from GitHub every ten minutes at most. */
const STANDING_EVERY_MS = 60_000

/** A read of one project's skills: what it answered, or why it could not. */
type Read = ProjectSkills | { error: string }

export function SkillsSettings({ projects }: UiSettingsProps) {
  const host = useModuleHost()
  const installed = usePolled<InstalledSkill[] | undefined>(() => readInstalled(host).then(answer => answer.skills), undefined, EVERY_MS, [], { remember: 'skills:installed' })
  const names = installed.value?.map(skill => skill.name) ?? []
  return (
    <SettingsSection description="What a coding agent reads to know how to do something. A run gets the skills installed here that are on for it, and its project’s own.">
      <Section title="Installed" {...(installed.value !== undefined && installed.value.length > 0 ? { count: installed.value.length } : {})}>
        <div className="space-y-6">
          <Slot of={installed} shape={<SettingsRowShapes rows={2} />}>
            {skills => (skills === undefined ? null : <InstalledList skills={skills} again={installed.reload} />)}
          </Slot>
          <InstallForm again={installed.reload} />
        </div>
      </Section>
      {projects.map(project => (
        // Where they come from in its heading, and the line under it says the rest (#2884).
        <Section key={project.id} title={`In ${project.name}’s repository`}>
          <div className="space-y-3">
            <p className="text-sm text-muted-foreground">
              The skills {project.name} keeps in <Code>.claude/skills</Code> or <Code>.agents/skills</Code>. Its runs get them, unless a profile or a session leaves one out; OpenAgent never changes them.
            </p>
            <ProjectSkillList project={project} installed={names} />
          </div>
        </Section>
      ))}
    </SettingsSection>
  )
}

/** The installed skills, a row each: what it says of itself, where it came from and where that stands on its branch, its default switch, Update and Remove. */
function InstalledList({ skills, again }: { skills: InstalledSkill[]; again: () => Promise<void> }) {
  if (skills.length === 0) return <p className="text-sm text-muted-foreground">No skill is added yet. Add one from its address on GitHub, or paste its SKILL.md.</p>
  return (
    <SettingsItems aria-label="Installed skills">
      {skills.map(skill => (
        <InstalledRow key={skill.name} skill={skill} again={again} />
      ))}
    </SettingsItems>
  )
}

function InstalledRow({ skill, again }: { skill: InstalledSkill; again: () => Promise<void> }) {
  const host = useModuleHost()
  const switching = useAction()
  const updating = useAction()
  // What the last Update said when it brought nothing new (#2920): what the skill is up to date with, until the next press.
  const [upToDate, setUpToDate] = useState<string>()
  const { source } = skill
  const stands = `skills:standing:${source?.address}:${source?.commit}`
  // Nothing until GitHub answered, and where it cannot be read: the commit is then its short hash.
  const { value: standing } = usePolled<SkillStanding | null>(source ? () => readStanding(host, skill.name) : null, null, STANDING_EVERY_MS, [stands], { remember: stands })
  const facts = [
    // Wraps where it is longer than the line (a phone), so the commit at its end is never cut off.
    source ? { fact: <From source={source} {...(standing?.name !== undefined ? { name: standing.name } : {})} />, className: 'whitespace-normal' } : 'Pasted',
    <>
      {standing?.newest && <CheckCircle2 role="img" aria-label={`Up to date with ${standing.branch}`} className="mr-1 inline size-3.5 align-text-bottom text-success" />}
      {`${source ? 'Updated' : 'Added'} ${formatRelative(skill.at)}`}
    </>,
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
          <Switch
            checked={skill.on}
            disabled={switching.busy}
            aria-label={`${skill.name}: every agent gets it by default`}
            onCheckedChange={(on: boolean) => void switching.run(async () => {
              const answer = await sendSwitch(host, skill.name, on)
              await again()
              return answer
            })}
          />
        </label>
      }
      actions={
        <span className="flex items-center gap-1">
          {source && (
            <Button size="sm" variant="ghost" loading={updating.busy} onClick={() => void updating.run(async () => {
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
            trigger={<Button size="sm" variant="ghost">Remove</Button>}
            title={`Remove ${skill.name}?`}
            body="No run gets it after this, whatever its profile or its session says. A run already going keeps it until it ends."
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

/** Where a skill came from and at which commit, each linked to its page on GitHub: "From brillout/skills/style at main~1". */
function From({ source, name }: { source: { address: string; commit: string }; name?: string }) {
  const repo = GITHUB_ADDRESS.exec(source.address.trim())?.[1]
  return (
    <>
      {'From '}
      {repo !== undefined ? (
        <a href={source.address.trim()} target="_blank" rel="noreferrer" className="underline underline-offset-2 hover:text-foreground">
          {sourceSaid(source.address)}
        </a>
      ) : (
        source.address
      )}
      {' at '}
      <Commit id={source.commit} name={name} url={repo !== undefined ? `https://github.com/${repo}/commit/${source.commit}` : undefined} />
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
        <h3 className="text-sm font-semibold">Add a skill</h3>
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
              Yes: every run gets it, unless its profile or its session turns it off. No: no run gets it until a profile or a session turns it on. The switch on its row changes this later.
            </AlertDialog.Description>
            {installing.error && <p role="alert" className="mt-2 text-xs text-danger">{installing.error}</p>}
            <div className={cn('mt-6 flex flex-wrap justify-end gap-2', DIALOG_PRESSES_CLASS)}>
              <AlertDialog.Close render={<Button variant="ghost" disabled={installing.busy}>Cancel</Button>} />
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

/**
 * One project's own skills: a row each, a command marked as one, a skill its runs do not have yet
 * said so, and one that takes the place of the installed skill of its name in the project's runs.
 */
function ProjectSkillList({ project, installed }: { project: UiProject; installed: readonly string[] }) {
  const host = useModuleHost()
  const read = usePolled<Read | undefined>(
    () => readSkills(host, project.id).catch((error: unknown) => {
      if (isUnreachable(error)) throw error
      return { error: error instanceof Error ? error.message : String(error) }
    }),
    undefined,
    EVERY_MS,
    [project.id],
    { remember: `skills:${project.id}` },
  )
  return (
    <Slot of={read} shape={<SettingsRowShapes rows={2} />}>
      {answer =>
        answer === undefined ? null : 'error' in answer ? (
          <p role="alert" className="text-sm text-danger">
            The skills of {project.name} could not be read: {answer.error}
          </p>
        ) : answer.skills.length === 0 ? (
          <p className="text-sm text-muted-foreground">{project.name} keeps none yet.</p>
        ) : (
          <SettingsItems aria-label={`Skills of ${project.name}`}>
            {answer.skills.map(skill => {
              // A command by what is typed in the message box; a skill not yet where runs start from, by that branch.
              const facts = [
                skill.command ? `/${skill.name}` : undefined,
                installed.includes(skill.name) ? 'In place of the installed one' : undefined,
                skill.waiting ? { fact: `Not on ${answer.startBranch ?? 'its branch'} yet`, className: 'text-warning' } : undefined,
              ].filter(fact => fact !== undefined)
              return (
                <SettingsItem
                  key={skill.name}
                  icon={skill.command ? SquareSlash : GraduationCap}
                  title={skill.name}
                  // Said whole: what a skill says of itself is what tells it apart, and a cut line would hide it.
                  detail={skill.description !== undefined ? <span className="whitespace-normal">{skill.description}</span> : undefined}
                  {...(facts.length > 0 ? { end: <Facts facts={facts} /> } : {})}
                />
              )
            })}
          </SettingsItems>
        )
      }
    </Slot>
  )
}

/** A path or a command in a sentence. */
function Code({ children }: { children: string }) {
  return <code className="rounded-sm bg-muted px-1 font-mono text-xs">{children}</code>
}
