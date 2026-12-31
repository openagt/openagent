import { useEffect, useRef, useState, type ReactNode, type RefObject } from 'react'
import { Button, ConfirmDialog, Dialog, useModuleHost, useOpenAgentDown, type ModuleCommandResult, type UiProject } from '@openagt/ui/module'
import { MAX_AGENTS, OWN_AUTOMATIONS_DIR, parseInterval, parseTimeOfDay, type AgentName, type PublishPick } from '../src/browser.js'
import { atRowsPace, draftProblem, draftRow, editArgs, editedWords, keptWhereHint, ownPaceArgs, removeWarning, removedWords, savedFile, saysTheSame, type AutomationDraft, type OpenedAutomation, type OwnPace } from './automation-form.js'
import { AgentsFields, LineFields, PaceFields, PromptField, PublishField, RunsOnFields, SaidShown, SaveWords, Section, type RunsOnDraft } from './fields.js'
import { EACH_KEEPS_OWN, agentOf, agentsArgs, agentsDraftOf, atOnce, atOnceWords, draftOf, pace, runsOnWords, paceArgs, paceProblem, publishes, record, rowTitle, saysAtOnce, server, spelled, stopped, withDraft, type AgentModels, type AgentsDraft, type PaceDraft, type SchedulerCommand } from './schedulers.js'

// The Edit dialog of the Automations page: one dialog over the page, with the same parts in the same order, for
// every row. What it does; when it runs: what it waits for, and how long it waits after a start; how many agents at once; what it runs on, a coding agent,
// a model, how hard it thinks and the account; when it finishes: its pull request opened, or every one merged
// by itself once its checks pass, with the account at the git host they push and open pull requests as, which is the computer's and
// no pick of the row's; or, for a row whose skill says how its runs end, that one line and no choice. A row that also
// resumes runs says those go on with their own.
//
// A row that comes from a skill of the project shows what it does greyed, since its words are the
// skill's, and its picks are this machine's (`scheduler set`): no tracked file changes. Its pace may
// follow the skill.
//
// A row a person made with "New automation" opens with its own words to change: what the agent is
// told, and, after when it runs, its shell line. Its pace is the automation's own,
// saved into its file with its words (`scheduler edit`); only a time of day, which is this
// machine's, is kept here (`set`). It can be removed, after one question (`remove`). When its
// file cannot be opened, changed by hand since it was saved, the panel says why and shows it as a
// skill's row.
//
// Save sends only what changed: the file's words, then, once they are taken, every pick in one
// command. One that is not taken stops there and says why, with everything still as picked.

const lower = (text: string): string => text.charAt(0).toLowerCase() + text.slice(1)

/** What a save of an automation's file answered: the file, where a run's checkout starts, and whether it is kept on this machine alone. */
type Written = ReturnType<typeof savedFile>

/** The pace this machine holds for a row, as `pace <command>` would be given it: `skill` when it holds none. */
function heldPace(row: SchedulerCommand): string[] {
  const pick = row.pace
  if (pick === undefined) return ['skill']
  if ('work' in pick) return ['work']
  const at = pick.at === undefined ? undefined : (parseTimeOfDay(pick.at)?.text ?? pick.at)
  return [parseInterval(pick.every)?.text ?? pick.every, ...(at !== undefined ? [at] : [])]
}

/**
 * The account at the git host the row's runs push and open pull requests as, in a line: asked once
 * as the panel opens, since asking may spawn the git host's tool. Nothing while it is asked, where
 * it could not be asked, and in a project on no host OpenAgent has an account at.
 */
function useOpensAs(project: UiProject): string | undefined {
  const host = useModuleHost()
  const [said, setSaid] = useState<string | undefined>()
  useEffect(() => {
    let live = true
    server(host)
      .opensAs(project.id, {})
      .then(
        answer => {
          const { login, error } = record(answer)
          if (!live) return
          if (typeof login === 'string' && login !== '') setSaid(`Its runs push and open pull requests as @${login}.`)
          else if (typeof error === 'string' && error !== '') setSaid(`Its runs can push and open pull requests as no account: ${error}`)
        },
        () => {},
      )
    return () => {
      live = false
    }
  }, [host, project.id])
  return said
}

export function EditPanel({
  project,
  scheduled: listed,
  opened,
  refused,
  agents: codingAgents,
  accounts,
  run,
  reload,
  onDirty,
  onClose,
  onRemoved,
  finalFocus,
}: {
  project: UiProject
  scheduled: SchedulerCommand
  /** The row's own automation as its file says it, for a row a person made: its words are then the panel's to change. */
  opened?: OpenedAutomation | undefined
  /** Why the file of a row a person made could not be opened. */
  refused?: string | undefined
  /** Every coding agent with the models it lists. */
  agents: readonly AgentModels[]
  /** Each coding agent's accounts on this computer, by name. */
  accounts: Partial<Record<AgentName, readonly string[]>>
  /** Run one command of the scheduler in the project, in turn with the page's other saves. */
  run: (args: string[]) => Promise<ModuleCommandResult>
  /** Read the rows again: a save is over once what it saved has been read back. */
  reload: () => Promise<unknown>
  /** Whether something in the panel is changed and not saved: closing it then would lose it. */
  onDirty: (dirty: boolean) => void
  onClose: () => void
  /** The row's automation was removed: what was deleted and what is left for the person to do. */
  onRemoved: (text: string) => void
  /** Where the keyboard goes once the dialog closes: the row's Edit press. */
  finalFocus?: RefObject<HTMLElement | null>
}) {
  /** The row as the panel opened: what is changed is held against it, so a save sends the person's changes alone, over what another tab or device set meanwhile. */
  const [scheduled] = useState(listed)
  const title = rowTitle(scheduled)
  /** What the file said when the panel opened, or was last saved from here. */
  const [file, setFile] = useState<AutomationDraft | undefined>(opened?.draft)
  /** The row's own automation as the panel opened: what its file said, at the pace the row ran at here. */
  const [base] = useState<AutomationDraft | undefined>(() => (opened ? atRowsPace(opened.draft, scheduled) : undefined))
  const [own, setOwn] = useState<AutomationDraft | undefined>(base)
  const [paceDraft, setPaceDraft] = useState<PaceDraft>(() => draftOf(scheduled))
  const [agents, setAgents] = useState<AgentsDraft>(() => (opened ? { kind: 'own', count: String(atOnce(scheduled)) } : agentsDraftOf(scheduled)))
  const [runsOn, setRunsOn] = useState<RunsOnDraft>(() => ({ agent: agentOf(scheduled), model: scheduled.model ?? 'skill', effort: scheduled.effort ?? 'skill', account: scheduled.account ?? 'skill' }))
  const [publish, setPublish] = useState<PublishPick>(scheduled.publish)
  const [saving, setSaving] = useState(false)
  const down = useOpenAgentDown()
  const [failed, setFailed] = useState<string | undefined>()
  const [asking, setAsking] = useState(false)
  /** Whether the person is asked to discard what they changed, having closed the dialog another way than Cancel. */
  const [leaving, setLeaving] = useState(false)
  /** What the file said when the panel last read or wrote it, by the name the tool gives it: a save is held against it, so it writes over no change made to the file by hand since. */
  const [version, setVersion] = useState<string | undefined>(opened?.version)
  /** The file as a save from here wrote it: said once the save is over, and with a later step that was not taken. */
  const [written, setWritten] = useState<Written | undefined>()
  const [saved, setSaved] = useState<Written | undefined>()
  const opensAs = useOpensAs(project)

  // What each part would send, and whether it differs from what the row has now.
  const counted = agentsArgs(agents)
  // A row a person made has a number alone: the one its file gives is no pick of this machine's.
  const ownCount = (typed: string): string => (own && typed === String(scheduled.skillAgents ?? 1) ? 'skill' : typed)
  const count = counted === undefined ? undefined : ownCount(counted[0]!)
  const paced = own ? ownPaceArgs(own) : paceArgs(paceDraft)
  // Whether the person changed the row's own words or pace. Held against the panel as it opened, not against the file: a pace picked on
  // this machine before the page had one place for it opens as the row's pace, and goes into the file only with a change of theirs.
  const touched = own !== undefined && base !== undefined && (!saysTheSame(own, base) || ownPaceArgs(own)?.join(' ') !== ownPaceArgs(base)?.join(' '))
  const changes = {
    file: touched && own !== undefined && file !== undefined && !saysTheSame(own, file),
    // A row a person made keeps only a time of day here: whatever else this machine holds for it goes once its pace is in its file.
    pace: paced !== undefined && (own ? touched && paced.join(' ') !== heldPace(scheduled).join(' ') : paced.join(' ') !== paceArgs(draftOf(scheduled))!.join(' ')),
    agents: count !== undefined && count !== ownCount(agentsArgs(agentsDraftOf(scheduled))![0]!),
    agent: runsOn.agent !== agentOf(scheduled),
    // Picking an agent takes the model, the level and the account picked for the row back, so one picked with another agent is always sent with it; and picking a model takes the level back.
    model: runsOn.model !== (scheduled.model ?? 'skill') || (runsOn.agent !== agentOf(scheduled) && runsOn.model !== 'skill'),
    effort: runsOn.effort !== (scheduled.effort ?? 'skill') || (runsOn.agent !== agentOf(scheduled) && runsOn.effort !== 'skill'),
    account: runsOn.account !== (scheduled.account ?? 'skill') || (runsOn.agent !== agentOf(scheduled) && runsOn.account !== 'skill'),
    publish: publish !== scheduled.publish,
  }
  const dirty = touched || changes.pace || changes.agents || changes.agent || changes.model || changes.effort || changes.account || changes.publish
  // Words that are not sent are not held against the form's limits: a prompt made longer by hand, in its file, still lets the row's picks be saved.
  const problem = (own && opened ? (changes.file ? draftProblem(own, opened.file) : paceProblem(own.pace)) : paceProblem(paceDraft)) ?? (counted ? undefined : `Type a whole number of agents, from 1 to ${MAX_AGENTS}.`)
  useEffect(() => onDirty(dirty && !saved), [dirty, saved])
  useEffect(() => () => onDirty(false), [])

  /** The row as it would read with everything in the panel saved: what the sentence under the fields describes. */
  const would = ((): SchedulerCommand | undefined => {
    if (count === undefined) return undefined
    let row: SchedulerCommand
    if (own) {
      // What its file would say, and the time of day this machine would hold, in place of what the row has now.
      const drafted = draftRow(own)
      if (!drafted) return undefined
      const { pace: _pace, every: _every, when: _when, waitsFor: _waitsFor, ...rest } = scheduled
      const { command: _command, on: _on, publish: _publish, ...said } = drafted
      row = { ...rest, ...said }
    } else {
      if (!paceArgs(paceDraft)) return undefined
      row = withDraft(scheduled, paceDraft)
    }
    const { agents: _agents, ...rest } = row
    const { runsOn: _runsOn, model: _model, effort: _effort, account: _account, ...unpicked } = { ...rest, ...(count !== 'skill' ? { agents: Number(count) } : {}), publish }
    return { ...unpicked, ...(runsOn.agent !== scheduled.home ? { runsOn: runsOn.agent } : {}), ...(runsOn.model !== 'skill' ? { model: runsOn.model } : {}), ...(runsOn.effort !== 'skill' ? { effort: runsOn.effort } : {}), ...(runsOn.account !== 'skill' ? { account: runsOn.account } : {}) }
  })()
  const sentence = would && `${pace(would)}. ${saysAtOnce(would) ? `${atOnceWords(atOnce(would), would.each)}. ` : ''}${runsOnWords(would, codingAgents)}. ${publishes(would)}.`

  const save = async (): Promise<void> => {
    if (problem !== undefined || paced === undefined || count === undefined) return
    const steps: [what: string, args: string[]][] = []
    if (changes.file && own && opened) steps.push(['It was', [...editArgs(own, opened.file)!, ...(version !== undefined ? [`--was=${version}`] : [])]])
    // The settings go in one command, which saves them all or, when one is refused, none: a command each, one after the other, took seconds (#3061).
    const settings = [
      ...(changes.pace ? [`--pace=${paced.join(' ')}`] : []),
      ...(changes.agents ? [`--agents=${count}`] : []),
      ...(changes.agent ? [`--agent=${runsOn.agent === scheduled.home ? 'skill' : runsOn.agent}`] : []),
      // What a new agent, or a new model, takes back by itself is not sent.
      ...(changes.model && !(changes.agent && runsOn.model === 'skill') ? [`--model=${runsOn.model}`] : []),
      ...(changes.effort && !((changes.agent || changes.model) && runsOn.effort === 'skill') ? [`--effort=${runsOn.effort}`] : []),
      ...(changes.account && !(changes.agent && runsOn.account === 'skill') ? [`--account=${runsOn.account}`] : []),
      ...(changes.publish ? [`--publish=${publish}`] : []),
    ]
    if (settings.length > 0) steps.push(['Its settings were', ['set', scheduled.command, ...settings]])
    setSaving(true)
    setFailed(undefined)
    let wrote = written
    for (const [what, args] of steps) {
      const answer = await run(args)
      if (!answer.ok) {
        await reload().catch(() => {})
        setSaving(false)
        // A file written by an earlier step stays written: the person is told, since nothing else would say so.
        const why = `${what} not saved: ${answer.error}`
        return setFailed(wrote ? `${stopped(why)} Its words and its pace are saved, in ${wrote.file}${wrote.onThisMachine ? '' : ': a change of yours to commit'}.` : why)
      }
      if (args[0] === 'edit') {
        wrote = savedFile(answer.output)
        setWritten(wrote)
        setFile(own)
        setVersion(wrote.version)
      }
    }
    await reload().catch(() => {})
    setSaving(false)
    // A change to a shared file is the person's to commit: the panel says so before it goes. Any other save is on the row already.
    if (wrote && !wrote.onThisMachine) setSaved(wrote)
    else onClose()
  }

  const remove = async (): Promise<void> => {
    setSaving(true)
    setFailed(undefined)
    const answer = await run(['remove', scheduled.command])
    if (answer.ok) onRemoved(removedWords(title, answer.output))
    await reload().catch(() => {})
    setSaving(false)
    if (!answer.ok) setFailed(`It was not removed: ${answer.error}`)
  }

  // Back from the question, the keyboard is on Remove, which asked it, not on the panel's first field.
  const removeButton = useRef<HTMLButtonElement>(null)
  const backFromAsking = useRef(false)
  useEffect(() => {
    if (asking || !backFromAsking.current) return
    backFromAsking.current = false
    removeButton.current?.focus()
  }, [asking])
  /** Back from the question to the panel: why a removal was not taken is said in the question alone. */
  const back = (): void => {
    setAsking(false)
    setFailed(undefined)
    backFromAsking.current = true
  }

  /** The dialog asked to close, by Escape, its ✕ or a click beside it: what is shown says what that means. */
  const closing = (): void => {
    if (saving) return
    if (asking) return back()
    // Changes not saved are lost only once the person says so: a slip of a key loses no prompt and no pick.
    if (dirty && !saved) return setLeaving(true)
    onClose()
  }
  const dialog = (heading: string, body: ReactNode, footer?: ReactNode) => (
    <Dialog open wide keepOnOutsidePress={dirty} title={heading} onOpenChange={next => !next && closing()} {...(finalFocus ? { finalFocus } : {})} footer={footer}>
      {body}
      <ConfirmDialog open={leaving} onOpenChange={setLeaving} title={`Discard your changes to ${title}?`} body="What you changed here is not saved." confirmLabel="Discard" onSuccess={onClose} />
    </Dialog>
  )

  // What stands in the form's place after a save or before a removal: one thing said, under the row's name.
  if (saved) {
    return dialog(
      `Saved ${title}`,
      <div className="text-sm">
        <p>
          Saved <span className="font-mono">{title}</span> again, in <span className="font-mono">{saved.file}</span>.
        </p>
        <p className="mt-2">{editedWords(saved)}</p>
      </div>,
      <div className="flex justify-end">
        {/* The dialog is open already: the press is focused as it comes. */}
        <Button autoFocus onClick={onClose}>
          Done
        </Button>
      </div>,
    )
  }

  if (asking) {
    return dialog(
      `Remove ${title}?`,
      <div className="text-sm">
        <p>{removeWarning(scheduled)}</p>
        {failed !== undefined && (
          <p role="alert" className="mt-2 text-xs text-danger">
            {failed}
          </p>
        )}
      </div>,
      <div className="flex justify-end gap-2">
        {/* The keyboard lands on the way out, not on the deletion. */}
        <Button autoFocus variant="secondary" disabled={saving} onClick={back}>
          Cancel
        </Button>
        <Button variant="destructive" disabled={saving || down} onClick={() => void remove()}>
          Remove
        </Button>
      </div>,
    )
  }

  const where = scheduled.onThisMachine ? 'on this computer' : 'on any computer that shares this repository'
  const skills = scheduled.every === undefined ? undefined : parseInterval(scheduled.every)
  const asSaid = scheduled.onThisMachine || scheduled.editable ? 'As it was saved' : 'As the skill says'
  return dialog(
    `Editing ${title}`,
    <div className="space-y-6">
      <Section title="What it does">
        {own ? (
          <fieldset disabled={saving} className="min-w-0 space-y-2">
            <PromptField prompt={own.prompt} autoFocus onChange={change => (setOwn({ ...own, ...change }), setFailed(undefined))} />
          </fieldset>
        ) : (
          <SaidShown
            description={scheduled.description}
            when={scheduled.when}
            waitsFor={scheduled.waitsFor}
            where={
              refused !== undefined
                ? `Its words cannot be changed here: ${refused}`
                : scheduled.onThisMachine
                  ? `Its words cannot be changed here: its file was changed by hand since it was saved. They are changed in the file itself, ${OWN_AUTOMATIONS_DIR}/${scheduled.command}.md.`
                  : `Its words are its skill's, ${title}: they are changed in the skill's file, by whoever writes the skill.`
            }
          />
        )}
      </Section>
      <Section title="When it runs">
        {own ? (
          <>
            <PaceFields
              name={`How long ${title} waits after a start`}
              draft={own.pace}
              work={own.when.trim() !== '' ? { waitsFor: own.waitsFor.trim() || undefined } : undefined}
              noWait={own.when.trim() !== ''}
              start={{ count: 1, unit: 'd' }}
              counted={`Counted from its last start, ${where}.`}
              disabled={saving}
              autoFocus={false}
              onChange={next => (setOwn({ ...own, pace: next as OwnPace }), setFailed(undefined))}
            />
            <fieldset disabled={saving} className="min-w-0 space-y-2">
              <LineFields project={project} said={own} agent={runsOn.agent} onChange={change => (setOwn({ ...own, ...change }), setFailed(undefined))} />
            </fieldset>
          </>
        ) : (
          <PaceFields
            name={`How long ${title} waits after a start`}
            draft={paceDraft}
            work={scheduled.when !== undefined ? { waitsFor: scheduled.waitsFor, checkEvery: scheduled.checkEvery } : undefined}
            asSaid={{ label: asSaid, says: scheduled.every !== undefined ? spelled(scheduled.every) : 'no wait' }}
            noWait={scheduled.when !== undefined && scheduled.every !== undefined}
            start={{ count: skills?.count ?? 1, unit: skills?.unit ?? 'd' }}
            counted={`Counted from its last start, ${where}.`}
            disabled={saving}
            autoFocus
            onChange={next => (setPaceDraft(next), setFailed(undefined))}
          />
        )}
      </Section>
      <Section title="How many at once">
        <AgentsFields
          name={`How many of ${title} at once`}
          draft={agents}
          asSaid={own ? undefined : { label: asSaid, says: lower(atOnceWords(scheduled.skillAgents ?? 1, scheduled.each)) }}
          each={scheduled.each === true}
          start={scheduled.skillAgents ?? 1}
          where={where}
          disabled={saving}
          onChange={next => (setAgents(next), setFailed(undefined))}
        />
      </Section>
      <Section title="What it runs on">
        <RunsOnFields command={scheduled} agents={codingAgents} accounts={accounts} picked={runsOn} disabled={saving} onChange={next => (setRunsOn(next), setFailed(undefined))} />
      </Section>
      <Section title="When it finishes">
        <PublishField finishes={scheduled.finishes} pick={publish} disabled={saving} onChange={next => (setPublish(next), setFailed(undefined))} />
        {scheduled.finishes === undefined && opensAs !== undefined && <p className="text-sm text-muted-foreground">{opensAs}</p>}
        {scheduled.each && scheduled.finishes === undefined && <p className="text-sm text-muted-foreground">{EACH_KEEPS_OWN}.</p>}
      </Section>
      <p className="text-sm">{problem ?? (dirty ? sentence : `${sentence} Nothing is changed yet.`)}</p>
    </div>,
    <div className="space-y-3">
      {failed !== undefined && (
        <p role="alert" className="text-xs text-danger">
          {failed}
        </p>
      )}
      <div className="flex flex-wrap items-center justify-between gap-3">
        {/* Beside the presses where both fit, else over them, at the full width. */}
        <p className="min-w-0 grow basis-60 text-xs text-muted-foreground">{keptWhereHint(opened)}</p>
        <div className="ml-auto flex gap-2">
          {/* Only what the tool wrote is the tool's to delete. */}
          {scheduled.editable && opened && (
            <Button ref={removeButton} variant="secondary" disabled={saving} onClick={() => (setAsking(true), setFailed(undefined))} className="text-danger">
              Remove
            </Button>
          )}
          <Button variant="secondary" disabled={saving} onClick={onClose}>
            Cancel
          </Button>
          <Button disabled={saving || down || problem !== undefined || !dirty} onClick={() => void save()}>
            <SaveWords saving={saving} />
          </Button>
        </div>
      </div>
    </div>,
  )
}
