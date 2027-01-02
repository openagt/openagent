import { Fragment, useEffect, useId, useRef, useState, type ReactNode } from 'react'
import { Plus } from 'lucide-react'
import { CodeWords, Linked, Button, Input, Label, RadioGroup, RadioGroupItem, RadioGroupOption, Select, SelectContent, SelectItem, SelectTrigger, SelectValue, Textarea, cn, useModuleHost, type UiProject } from '@openagt/ui/module'
import { effortLabel, InstallMissing } from '@openagt/sessions/parts'
import { AGENTS, AGENT_LABELS, AGENT_SKILLS_DIRS, MAX_AGENTS, MAX_COUNT, PACE_UNITS, takesTimeOfDay, type AgentName, type PaceUnit, type PublishPick } from '../src/browser.js'
import { triedLine, writtenLine, type TriedLine } from './automation-form.js'
import { EACH_AT_ONCE, PRINTS_SOMETHING, PUBLISH_DETAILS, PUBLISH_LABELS, PUBLISH_PICKS, UNIT_WORDS, modelEfforts, modelLabel, runScheduler, sentence, stopped, type AgentModels, type AgentsDraft, type PaceDraft, type AutomationStatus } from './schedulers.js'

// The fields of the Automations page, shared by the Edit panel of a row and the "New automation"
// form, so a thing is picked the same way wherever it is picked: what the agent is told and the
// shell line that says there is work, with "Try it"; when a row runs: what it waits for, said in a
// line, and the one choice a person has, how often it runs; how many agents may work
// on it at once; which agent provider, model, effort and account its sessions are on; and what happens when one finishes.

/** A small text beside or under a field: what it means, or that it is optional. */
const hint = 'text-xs text-muted-foreground'

/** A field typed into or picked from, on a phone: a finger's 44, as the form's presses. */
export const PHONE_FIELD = 'max-md:h-11'

/** The choice that follows the person, of a model, a level or an account: a session its row names none for starts on what their Default profile picks for its agent, as their sessions do, the next account with room taking over at a limit. */
export const AS_DEFAULT = 'As your Default agent profile'

/**
 * A form's foot: where it is kept, then its presses. It stays in view at the window's foot (on a phone,
 * on the bar of pages) while the form is longer than the window, and what scrolls under it fades out
 * at its edge, as under the chat's bar.
 */
export function FormFoot({ where, children }: { where: ReactNode; children: ReactNode }) {
  return (
    <div className="sticky bottom-(--foot) -mx-3 flex flex-wrap items-center justify-between gap-3 bg-background px-3 py-3 before:pointer-events-none before:absolute before:inset-x-0 before:bottom-full before:h-4 before:bg-gradient-to-t before:from-background">
      {/* Beside the presses where both fit, else over them, at the full width. */}
      <p className="min-w-0 grow basis-60 text-xs text-muted-foreground">{where}</p>
      {/* On a phone a finger's 44 high, as a dialog's presses are. */}
      <div className="ml-auto flex gap-2 max-md:[&_button]:h-11">{children}</div>
    </div>
  )
}

/** A part of a panel: its name, then its fields. */
export function Section({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section aria-label={title} className="space-y-2">
      <h4 className="text-sm font-semibold">{title}</h4>
      {children}
    </section>
  )
}

/** A save press's words: "Saving…" while it saves, in the room the longer of the two takes, so the press keeps its width. */
export function SaveWords({ saving }: { saving: boolean }) {
  return (
    <span className="inline-grid *:col-start-1 *:row-start-1">
      <span aria-hidden={saving || undefined} className={cn(saving && 'invisible')}>
        Save
      </span>
      <span aria-hidden={!saving || undefined} className={cn(!saving && 'invisible')}>
        Saving…
      </span>
    </span>
  )
}

/** What a person's own automation says, as typed: what the agent is told, its shell line, and what the line waits for. */
export interface Said {
  prompt: string
  when: string
  waitsFor: string
}

/** What the agent is told, for an automation a person wrote: the first of "What it does". */
export function PromptField({ prompt, autoFocus, onChange }: { prompt: string; autoFocus: boolean; onChange: (change: Partial<Said>) => void }) {
  return (
    <>
      <Label htmlFor="automation-prompt">Prompt</Label>
      <Textarea id="automation-prompt" rows={4} autoFocus={autoFocus} value={prompt} onChange={e => onChange({ prompt: e.target.value })} placeholder="Answer each new comment below." />
    </>
  )
}

/**
 * The optional shell line of an automation a person wrote, after the choices of when it runs, which
 * it can take over: a line that prints what is new, with what it waits for in plain words. "Write the command" asks
 * `agent` for a line from those words and puts it in the line's box, saving nothing: the person
 * reads it, and "Try it" runs it once in the project and shows what it printed and whether an
 * agent would start; nothing is saved and nothing starts. An answer shown is for the line as it
 * stands: changing the line takes it away, and an answer that comes back late is dropped, a
 * written line too. Most automations run by time alone, so until a row has a line, or the person
 * asks for one, the fields fold behind one press, and what it does and when it runs lead the form.
 */
export function LineFields({ project, said, agent, onChange }: { project: UiProject; said: Said; agent: AgentName; onChange: (change: Partial<Said>) => void }) {
  const host = useModuleHost()
  const [shown, setShown] = useState(said.when.trim() !== '' || said.waitsFor.trim() !== '')
  const waitsFor = useRef<HTMLInputElement>(null)
  /** Unfolded by the press: the words' field takes the focus, never on a form opened with a line. */
  const unfolded = useRef(false)
  useEffect(() => {
    if (shown && unfolded.current) waitsFor.current?.focus()
  }, [shown])
  const [tried, setTried] = useState<'trying' | TriedLine | undefined>()
  const [written, setWritten] = useState<'writing' | string | undefined>()
  /** The last try asked for: an answer to an earlier one, come back late, changes nothing. */
  const asked = useRef(0)
  /** The same for "Write the command": the line typed since, or the words, wins over a late answer. */
  const askedLine = useRef(0)
  const line = said.when.trim()
  const words = said.waitsFor.trim()
  const lineChanged = (when: string): void => {
    onChange({ when })
    // The answer shown, and a try in flight, were for the line as it was.
    asked.current++
    setTried(undefined)
  }
  const tryIt = async (): Promise<void> => {
    const mine = ++asked.current
    setTried('trying')
    const answer = await runScheduler(host, project.id, ['try', `--when=${line}`])
    if (asked.current !== mine) return
    setTried(answer.ok ? triedLine(answer.output) : { printed: '', verdict: `Could not try the command: ${answer.error}`, tone: 'failed' })
  }
  const writeIt = async (): Promise<void> => {
    const mine = ++askedLine.current
    setWritten('writing')
    const answer = await runScheduler(host, project.id, ['write-line', `--words=${words}`, `--agent=${agent}`])
    if (askedLine.current !== mine) return
    const read = answer.ok ? writtenLine(answer.output) : { said: `Could not write the command: ${answer.error}` }
    if ('line' in read) lineChanged(read.line)
    setWritten('said' in read ? read.said : undefined)
  }
  if (!shown)
    return (
      <Button
        variant="secondary"
        aria-expanded={false}
        onClick={() => ((unfolded.current = true), setShown(true))}
        className={PHONE_FIELD}
      >
        <Plus className="size-4" aria-hidden />
        Start it only when there is work
      </Button>
    )
  return (
    <>
      <Label htmlFor="automation-waits-for" className="pt-2">
        Condition, in plain words <span className={hint}>optional</span>
      </Label>
      <Input
        id="automation-waits-for"
        ref={waitsFor}
        type="text"
        value={said.waitsFor}
        onChange={e => {
          onChange({ waitsFor: e.target.value })
          askedLine.current++
          setWritten(undefined)
        }}
        placeholder="when someone commented"
        className={PHONE_FIELD}
      />
      <div className="flex flex-wrap items-center gap-3">
        <Button variant="secondary" disabled={words === '' || written === 'writing'} onClick={() => void writeIt()} className={PHONE_FIELD}>
          {written === 'writing' ? 'Writing…' : 'Write the command'}
        </Button>
        <span className={hint}>{AGENT_LABELS[agent]} turns the condition into the shell command below, for a fraction of a cent.</span>
      </div>
      {written !== undefined && written !== 'writing' && (
        <p role="status" aria-label="What the agent answered" className="text-sm text-danger">
          {written}
        </p>
      )}
      <Label htmlFor="automation-when" className="pt-2">
        Shell command that prints what is new <span className={hint}>needed for the condition</span>
      </Label>
      <Textarea
        id="automation-when"
        rows={2}
        value={said.when}
        onChange={e => {
          lineChanged(e.target.value)
          askedLine.current++
          setWritten(undefined)
        }}
        placeholder={'gh api "repos/{owner}/{repo}/issues/comments?since=$LAST_RUN" --jq \'[.[] | select(.body | startswith("🤖") | not) | {url: .html_url}]\''}
        spellCheck={false}
        className="min-h-12 font-mono text-xs"
      />
      <p className={hint}>
        Runs up to once a minute. If it prints anything but an empty list, an agent starts and gets what it printed. <span className="font-mono">$LAST_RUN</span> is when the automation last started, or was switched on if that is later.
      </p>
      <div className="flex flex-wrap items-center gap-3">
        <Button variant="secondary" disabled={line === '' || tried === 'trying'} onClick={() => void tryIt()} className={PHONE_FIELD}>
          {tried === 'trying' ? 'Trying…' : 'Try it'}
        </Button>
        <span className={hint}>Runs the command once. No agent starts.</span>
      </div>
      {tried !== undefined && tried !== 'trying' && (
        <div role="status" aria-label="What the command printed" className="rounded-md bg-muted px-3 py-2 text-sm">
          <p className={cn(tried.tone === 'start' && 'text-success', tried.tone === 'failed' && 'text-danger')}><CodeWords text={tried.verdict} /></p>
          {tried.printed !== '' && <pre className="mt-2 max-h-48 overflow-auto whitespace-pre-wrap break-words font-mono text-xs"><Linked text={tried.printed} /></pre>}
          {tried.lastRun !== undefined && <p className="mt-2 text-xs text-muted-foreground">Tried as if the automation last started a day ago: $LAST_RUN was {tried.lastRun}.</p>}
        </div>
      )}
    </>
  )
}

/**
 * "What it does", for a row whose words are not the panel's to change: a skill of the project, or
 * an automation whose file the panel could not open. Greyed: what it says it does, its shell line
 * when it has one, and where its words are changed.
 */
export function SaidShown({ description, when, where }: { description?: string | undefined; when?: string | undefined; where: string }) {
  return (
    <div className="space-y-2 opacity-70">
      <p className="rounded-md bg-muted px-3 py-2 text-sm">{description ?? 'No description'}</p>
      {when !== undefined && (
        <>
          <p className="text-sm">Shell command that checks for work</p>
          <pre className="max-h-32 overflow-auto whitespace-pre-wrap break-words rounded-md bg-muted px-3 py-2 font-mono text-xs">{when}</pre>
        </>
      )}
      <p className="text-xs text-muted-foreground">{where}</p>
    </div>
  )
}

/**
 * "When it runs": the one place a row's pace is picked, in two parts that are not the same kind
 * of thing. First what the row waits for, which is no choice: a row with a shell line (`work`)
 * starts only when the line finds work, and the scheduler asks it every minute, or as often as its skill says; a row without
 * one runs by time alone, and nothing is said. Then the one choice, "Run every", or "Run at most every" beside a
 * shell line: how long the row leaves between two starts. A row that follows something else has that as its first choice (`asSaid`,
 * its label with what it says: "As the skill says", "6 hours"); then a number and a unit, with a
 * time of day beside days, weeks or months; then "No limit" (`noWait`), where the shell line alone
 * can say when. Beside a shell line a time of day is "not before", on every day: the row starts once the line
 * finds work, which may be later that day. Picking the number from another choice starts from
 * `start`. With one choice only there is nothing to pick, and no dot is drawn.
 */
export function PaceFields({
  name,
  draft,
  work,
  asSaid,
  noWait,
  start,
  disabled,
  autoFocus,
  onChange,
}: {
  /** What the choices are of, to tell this group from another's. */
  name: string
  draft: PaceDraft
  /** The row has a shell line: what the line waits for, in plain words, when they are said, and how often it is asked when its skill says (`15s`). Absent for a row that runs by time alone. */
  work?: { waitsFor?: string | undefined; checkEvery?: string | undefined } | undefined
  asSaid?: { label: string; says: string } | undefined
  /** Whether "No limit" is offered: only where a shell line can say when alone. */
  noWait: boolean
  start: { count: number; unit: PaceUnit }
  disabled: boolean
  /** Whether the keyboard lands on the choice in force. */
  autoFocus: boolean
  onChange: (next: PaceDraft) => void
}) {
  const typed = draft.kind === 'every' ? draft : { kind: 'every' as const, count: String(start.count), unit: start.unit, at: '' }
  const timed = takesTimeOfDay(typed.unit)
  // A pick of "No limit" made before its shell line was taken away still shows, so the person sees what to change.
  const offersNoWait = noWait || draft.kind === 'work'
  const choice = asSaid !== undefined || offersNoWait
  const own = draft.kind === 'every'
  const heading = useId()
  const group = useRef<HTMLDivElement>(null)
  useEffect(() => {
    if (autoFocus) group.current?.querySelector<HTMLElement>('[role="radio"][aria-checked="true"]')?.focus()
  }, [])
  const time = useRef<HTMLInputElement>(null)
  // A time left half typed has no text; the browser says so on the field, which shows only beside a unit that takes a time of day.
  const wait = (change: { count?: string; unit?: PaceUnit; at?: string } = {}): PaceDraft => {
    const next = { kind: 'every' as const, count: typed.count, unit: typed.unit, at: typed.at, ...change }
    return takesTimeOfDay(next.unit) && time.current?.validity.badInput ? { ...next, atHalfTyped: true } : next
  }
  const pick = (kind: unknown): void => onChange(kind === 'every' ? wait() : kind === 'work' ? { kind: 'work' } : { kind: 'skill' })
  const interval = (
    // A field typed into is the pick: nobody types a wait and means another choice.
    <div className={cn('flex flex-wrap items-center gap-2 text-sm', !own && 'opacity-60')}>
      <Input type="number" name="every" min={1} max={MAX_COUNT} value={typed.count} disabled={disabled} onChange={e => onChange(wait({ count: e.target.value }))} aria-label="Interval" className={cn('w-20', PHONE_FIELD)} />
      <Select items={PACE_UNITS.map(unit => ({ value: unit, label: unitWord(unit, typed.count) }))} value={typed.unit} disabled={disabled} onValueChange={unit => onChange(wait({ unit: unit as PaceUnit }))}>
        <SelectTrigger aria-label="Unit of the interval" className={cn('w-28', PHONE_FIELD)}>
          <SelectValue />
        </SelectTrigger>
        <SelectContent>
          {PACE_UNITS.map(unit => (
            <SelectItem key={unit} value={unit}>
              {unitWord(unit, typed.count)}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
      {timed && (
        <>
          <span>{work ? 'not before' : 'at'}</span>
          <Input
            ref={time}
            type="time"
            name="at"
            value={typed.at}
            disabled={disabled}
            onChange={e => onChange(wait({ at: e.target.value }))}
            // Chrome sends no change while a blank time is typed part-way, so leaving the field tells it; left as it was, it picks nothing.
            onBlur={e => e.target.validity.badInput !== (own && draft.atHalfTyped === true) && onChange(wait({ at: e.target.value }))}
            aria-label={work ? 'Not before this time of day' : 'Time of day'}
            className={cn('w-auto', PHONE_FIELD)}
          />
          <span className={hint}>optional, this computer's time{typed.unit === 'mo' ? '; a month counts as 30 days' : ''}</span>
        </>
      )}
    </div>
  )
  return (
    <div className="space-y-3">
      {work && (
        <p className="text-sm">
          {stopped(sentence(work.waitsFor ?? PRINTS_SOMETHING))} <span className="text-muted-foreground">Checked at most every {work.checkEvery !== undefined ? `${parseInt(work.checkEvery, 10)} seconds` : 'minute'}.</span>
        </p>
      )}
      {/* One group with one name. With choices it is the radio group, named for the row; with the
          number alone, the fields are a group named by the heading over them. */}
      <div {...(choice ? {} : { role: 'group', 'aria-labelledby': heading })} className="space-y-2">
        <p id={heading} className="text-sm font-medium">
          {work ? 'Run at most every' : 'Run every'}
        </p>
        {choice ? (
          <RadioGroup ref={group} aria-label={name} value={draft.kind} onValueChange={pick} disabled={disabled}>
            {asSaid && (
              // On a phone what the skill says goes under the label, which otherwise breaks at every word.
              <RadioGroupOption value="skill">
                {asSaid.label}
                <span className={hint}>({asSaid.says})</span>
              </RadioGroupOption>
            )}
            <div className="flex items-start gap-2">
              <RadioGroupItem value="every" aria-label="An interval you set" className="mt-2" />
              {interval}
            </div>
            {offersNoWait && (
              <RadioGroupOption value="work">
                No limit
                <span className={hint}>{noWait ? 'as soon as there is work' : 'needs a shell command'}</span>
              </RadioGroupOption>
            )}
          </RadioGroup>
        ) : (
          interval
        )}
        <p className={hint}>Counted from its last start.</p>
      </div>
    </div>
  )
}

/** A unit as its menu names it beside a count: "hour" beside 1, "hours" beside any other. */
function unitWord(unit: PaceUnit, count: string): string {
  return Number(count) === 1 ? UNIT_WORDS[unit] : `${UNIT_WORDS[unit]}s`
}

/**
 * "How many at once": how many agents may work on a row at the same time. A row that follows its
 * skill has that as its first choice (`asSaid`), beside a number the person types; a row a person
 * made has the number alone. A new agent still starts only when the row is due. A row with `each`
 * says that each thing it answers gets one agent.
 */
export function AgentsFields({ name, draft, asSaid, start, each = false, disabled, onChange }: { name: string; draft: AgentsDraft; asSaid?: { label: string; says: string } | undefined; start: number; each?: boolean; disabled: boolean; onChange: (next: AgentsDraft) => void }) {
  const typed = draft.kind === 'own' ? draft : { kind: 'own' as const, count: String(start) }
  const count = (
    <div className={cn('flex flex-wrap items-center gap-2 text-sm', draft.kind !== 'own' && 'opacity-60')}>
      <span>Up to</span>
      <Input type="number" name="agents" min={1} max={MAX_AGENTS} value={typed.count} disabled={disabled} onChange={e => onChange({ kind: 'own', count: e.target.value })} aria-label="How many agents" className={cn('w-20', PHONE_FIELD)} />
      <span>{Number(typed.count) === 1 ? 'agent' : 'agents'} at once</span>
    </div>
  )
  return (
    <fieldset disabled={disabled} className="min-w-0 space-y-2">
      {asSaid ? (
        <RadioGroup aria-label={name} value={draft.kind} onValueChange={kind => onChange(kind === 'own' ? typed : { kind: 'skill' })} disabled={disabled}>
          <RadioGroupOption value="skill">
            {asSaid.label}
            <span className={hint}>({asSaid.says})</span>
          </RadioGroupOption>
          <div className="flex items-start gap-2">
            <RadioGroupItem value="own" aria-label="A number you set" className="mt-2" />
            {count}
          </div>
        </RadioGroup>
      ) : (
        count
      )}
      {each && <p className={hint}>{EACH_AT_ONCE}.</p>}
    </fieldset>
  )
}

/**
 * "When it finishes": what a session does with its work. Two choices, each with what it means: its pull
 * request opened, the default, or every one set to merge by itself once its checks pass. A row whose skill says how its sessions finish has no choice: its one line, as the skill says it.
 */
export function PublishField({ finishes, pick, disabled, onChange }: { /** The skill's line, for a row with no choice. */ finishes: string | undefined; pick: PublishPick; disabled: boolean; onChange: (next: PublishPick) => void }) {
  const id = useId()
  if (finishes !== undefined) return <p className="text-sm">{finishes}</p>
  return (
    <RadioGroup aria-label="When it finishes" value={pick} onValueChange={next => onChange(next as PublishPick)} disabled={disabled} className="gap-3">
      {PUBLISH_PICKS.map(choice => (
        // The dot is named by its label alone, and described by what it means.
        <label key={choice} className="flex items-start gap-2 text-sm leading-snug has-[[data-disabled]]:opacity-50">
          <RadioGroupItem value={choice} aria-label={PUBLISH_LABELS[choice]} aria-describedby={`${id}-${choice}`} className="mt-0.5" />
          <span className="grid gap-0.5">
            <span>{PUBLISH_LABELS[choice]}</span>
            <span id={`${id}-${choice}`} className={hint}>
              {PUBLISH_DETAILS[choice]}
            </span>
          </span>
        </label>
      ))}
    </RadioGroup>
  )
}

/** The model a row's sessions start on, while a person picks: the one that follows from its skill and the person's Default profile (`skill`), or a model's id. */
export type ModelDraft = 'skill' | (string & {})

/** What a row's sessions are on, while a person picks: the agent provider, the model, how hard it thinks and the account; `skill` for each but the agent is no pick of the row's, and follows. */
export interface RunsOnDraft {
  agent: AgentName
  model: ModelDraft
  /** A level of the model, as the agent names it; `skill` for the person's Default profile's. */
  effort: 'skill' | (string & {})
  /** One of the agent's accounts on this computer, by its name; `skill` for the one their Default profile starts on, else the one with room that resets first. */
  account: 'skill' | (string & {})
}

/** One line of the part: its label, then its select, the label as wide on every line so the selects line up. */
function PickLine({ id, label, items, value, disabled, width, onChange }: { id: string; label: string; items: readonly { value: string; label: string }[]; value: string; disabled: boolean; width: string; onChange: (next: string) => void }) {
  return (
    <div className="flex flex-wrap items-center gap-2 text-sm">
      <Label htmlFor={id} className="w-16">
        {label}
      </Label>
      {/* The select says `null` by itself when the pick leaves the list, as a model does when another agent is picked: nobody picked that. */}
      <Select items={items} value={value} disabled={disabled} onValueChange={next => next !== null && onChange(next as string)}>
        <SelectTrigger id={id} className={cn(width, PHONE_FIELD)}>
          <SelectValue />
        </SelectTrigger>
        <SelectContent>
          {items.map(item => (
            <SelectItem key={item.value} value={item.value}>
              {item.label}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
    </div>
  )
}

/** The choices of a select: what follows when nobody picks first, then those offered, then the pick when it is none of them, so it is still shown as the pick. */
function withPicked(first: string, offered: readonly { value: string; label: string }[], picked: string): { value: string; label: string }[] {
  return [{ value: 'skill', label: first }, ...offered, ...(picked !== 'skill' && !offered.some(o => o.value === picked) ? [{ value: picked, label: picked }] : [])]
}

/**
 * "Agent", "Model", "Effort" and "Account": the agent provider a row's sessions are on, the model they
 * start on, how hard it thinks, and the account of the agent's they start on. An agent
 * whose plugin is off is offered only where it is picked already. One that reads no folder the row's
 * skill is in cannot run it, and is offered greyed with why. The
 * models are the picked agent's own list; the first choice is the one that follows when nobody
 * picks: what the skill names, else what the person's Default profile picks for that agent, as
 * their sessions start on. The levels are the model's own, so a level is offered only once the row names a model; the
 * first follows the Default profile. The accounts are the agent's on this computer; the first
 * follows it too, else is the one with room that resets first. Picking another agent starts the rest from their first choice,
 * and another model its level: each is one agent's, a level one model's.
 */
export function RunsOnFields({
  automation,
  agents,
  accounts,
  picked,
  disabled,
  onChange,
  onInstalled,
}: {
  automation: Pick<AutomationStatus, 'skillModel' | 'skillModelAgent' | 'able'>
  /** Every agent provider with the models it lists. */
  agents: readonly AgentModels[]
  /** Each agent provider's accounts on this computer, by name. */
  accounts: Partial<Record<AgentName, readonly string[]>>
  picked: RunsOnDraft
  disabled: boolean
  onChange: (next: RunsOnDraft) => void
  /** Told once an agent provider was installed here: its models can be read. */
  onInstalled: () => void
}) {
  const { agent, model, effort, account } = picked
  const lists = agents.find(a => a.value === agent)
  const listed = lists?.models ?? []
  const skillsModel = agent === automation.skillModelAgent ? automation.skillModel : undefined
  const follows = skillsModel !== undefined ? `As the skill says (${modelLabel(agents, agent, skillsModel)})` : AS_DEFAULT
  const offered = AGENTS.filter(a => a === agent || agents.some(one => one.value === a))
  const unable = offered.filter(a => !automation.able.includes(a))
  // A model picked before that the agent does not list, or has not listed yet, is still the pick.
  const models = withPicked(follows, listed.map(one => (one.mayTrain ? { ...one, label: `${one.label} (may use what you send)` } : one)), model)
  // The model the sessions start on, where the row names one: the levels are its own.
  const named = model !== 'skill' ? model : skillsModel
  const levels = withPicked(AS_DEFAULT, modelEfforts(agents, agent, named).map(({ id }) => ({ value: id, label: effortLabel(id) })), effort)
  const owned = withPicked(AS_DEFAULT, (accounts[agent] ?? []).map(name => ({ value: name, label: name })), account)
  return (
    // `min-w-0`: a fieldset is as wide as its widest field by default, and on a phone the model's would carry the
    // whole part, its notes too, past the form's edge and out from under its foot.
    <fieldset disabled={disabled} className="min-w-0 space-y-2">
      <div className="flex flex-wrap items-center gap-2 text-sm">
        <Label htmlFor="automation-agent" className="w-16">
          Agent
        </Label>
        <Select items={offered.map(a => ({ value: a, label: AGENT_LABELS[a] }))} value={agent} disabled={disabled} onValueChange={next => onChange({ agent: next as AgentName, model: 'skill', effort: 'skill', account: 'skill' })}>
          <SelectTrigger id="automation-agent" className={cn('w-44', PHONE_FIELD)}>
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            {offered.map(a => (
              <SelectItem key={a} value={a} disabled={!automation.able.includes(a) && a !== agent}>
                {AGENT_LABELS[a]}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </div>
      <PickLine id="automation-model" label="Model" items={models} value={model} disabled={disabled} width="w-72 max-w-full" onChange={next => onChange({ ...picked, model: next, effort: 'skill' })} />
      {/* Why the agent's own models are not offered: it is still being asked, or could not say. A model can still be picked by its id from the command line. */}
      {listed.length === 0 && lists?.modelsNote !== undefined && <p className="text-xs text-muted-foreground"><CodeWords text={lists.modelsNote} /></p>}
      {lists?.missing && <InstallMissing missing={[agent]} onInstalled={onInstalled} />}
      {listed.find(one => one.value === model)?.mayTrain && <p className="text-xs text-muted-foreground">The model provider may use what you send to improve the model.</p>}
      <PickLine id="automation-effort" label="Effort" items={levels} value={effort} disabled={disabled} width="w-72 max-w-full" onChange={next => onChange({ ...picked, effort: next })} />
      {named === undefined && <p className="text-xs text-muted-foreground">To pick an effort, pick a model first.</p>}
      <PickLine id="automation-account" label="Account" items={owned} value={account} disabled={disabled} width="w-72 max-w-full" onChange={next => onChange({ ...picked, account: next })} />
      {account !== 'skill' && <p className="text-xs text-muted-foreground">While {account} is at its usage limit, no new session starts, and a running one moves to the next account with usage left.</p>}
      {unable.map(a => (
        <p key={a} className="text-xs text-muted-foreground">
          {AGENT_LABELS[a]} cannot run this automation: its skill is not in {AGENT_SKILLS_DIRS[a].map((dir, i) => <Fragment key={dir}>{i > 0 && ' or '}<span className="font-mono">{dir}</span></Fragment>)}.
        </p>
      ))}
      {agent === 'codex' && <p className="text-xs text-muted-foreground">Codex does not report what a session costs.</p>}
      {agent === 'opencode' && <p className="text-xs text-muted-foreground">OpenCode does not report how much usage is left, so its sessions start without that check.</p>}
    </fieldset>
  )
}
