import { useEffect, useMemo, useState, type ReactNode } from 'react'
import { Bot, ChevronDown, Download, Eye, Gauge, Shrink, Sparkles, UserRound, Users } from 'lucide-react'
import { AUTOMATIC_ACCOUNT, type AgentDriverOptions, type AgentPicks, type ContextPick, type ProfileAgentOptions, type SessionOptions } from '../src/session-options.js'
import type { AgentDefaults } from '../src/in-force.js'
import { DEFAULT_CONTEXT_CAP, capWords, capsUnder, holdsFullWindow, agentOver, profileAgentOver, inForce } from '../src/browser.js'
import type { DriverEffort } from '@openagt/agent-driver/browser'
import {
  MenuTick,
  DropdownMenu,
  DropdownMenuCheckboxItem,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
  PackageLogo,
  Segmented,
  Tooltip,
  TooltipContent,
  TooltipTrigger,
  cn,
  segmentClass,
  useModuleHost,
  ACCOUNTS_SETTINGS,
} from '@openagt/ui/module'
import { effortLabel, InstallMissing, SetupGroup, SetupLine, SetupLoading, SetupRow, SetupSaid, type UiComposerControlProps, type UiSaidEntry } from '@openagt/sessions/parts'
import { AccountRing, AgentAccountsRow, standingWords } from './AgentAccounts.js'
import { accountUse, firstAccount, sessionAccounts, startingOn, useAccounts, useAllAccounts, type AccountRow, type AccountsView } from './accounts.js'
import { agentOptions, listedId, modelEfforts, modelName, modelWindow, newestAndMore, sharedStart, type AgentOption, type ModelOption } from './models.js'
import { CapItems, FULL_WINDOW, fullWindowWords } from './pages/components/ContextCaps.js'
import { useAgentsOffered, useDefaults } from './reads.js'
import type { AgentOffered } from '../src/in-dashboard/server.js'

// The agent provider, its model and how hard it thinks (#650/#656/#658), as the "Agent" part of the
// one menu under the message box (`composer.control` at `agent`, his pick A, 2026-11-27): a row each,
// every choice in view, one press each. The models are the picked agent's own, so an incompatible
// pair (Codex with a Claude model) can't be chosen, and the levels the picked model's own. Then a row
// of the agent's accounts on this computer, the one picked lit, or `Automatic` where none is: who runs it is
// picked where what runs is. The menu's button says the model and the level ("Opus 5.5 Low"), then the account by a ring of how full it is.
//
// Never "Default" (his ask, 2026-12-01), which names nothing: where nothing is picked, the model and
// the level the next session is on are lit, as its start reads them (sessions' `starts-on.ts`).
//
// In the launcher a pick is that session's alone, over its profile's (#3072). In a session it says
// what the session's record keeps, and offers its model and effort among its agent provider's own (#3004),
// its Context too: a pick goes with the next message. In a profile's editor, over Default's: the
// agent provider a session starts on, then what each agent starts on, whichever that is (#3232), with
// the accounts of it that its sessions may take.

/** What is said where no model, or no level, is picked, and none is known. */
const NOT_PICKED = 'Not picked'

/** agent-driver's slice of the options. */
function sliceOf(options: SessionOptions): AgentDriverOptions {
  return options['agent-driver'] ?? {}
}

/** agent-driver's slice of a profile's options. */
function profileSliceOf(options: SessionOptions): ProfileAgentOptions {
  return options['agent-driver'] ?? {}
}

/** Picks as a change makes them: a part set to `undefined` is removed. */
type Change<T> = { [K in keyof T]?: T[K] | undefined }

/** What a change leaves: the parts that are set. */
const changed = <T,>(change: Change<T>): T => Object.fromEntries(Object.entries(change).filter(([, value]) => value !== undefined)) as T

/** The account pressed in the Account row, as options keep it over `under`, the pick beneath them: `Automatic` is no pick, but where it undoes that one. */
const accountPicked = (pressed: string, under: string | undefined): string | undefined => (pressed === AUTOMATIC_ACCOUNT && !under ? undefined : pressed)

/** The lists of accounts an agent's options name the ones of that its sessions may take. */
type AccountsList = 'claude' | 'codex' | 'opencode'

/** Whether none of the accounts a session can take is the one picked, so a session starts on the one that resets first. */
const isAutomatic = (view: AccountsView, picked: string | undefined): boolean => !sessionAccounts(view).some(account => account.id === picked)

/** The options with agent-driver's slice changed, a session's or a profile's, an empty one left out. */
function withSlice(options: SessionOptions, slice: Change<AgentDriverOptions & ProfileAgentOptions>): SessionOptions {
  const { 'agent-driver': _was, ...rest } = options
  const kept = changed<AgentDriverOptions>(slice)
  return Object.keys(kept).length > 0 ? { ...rest, 'agent-driver': kept } : rest
}

/**
 * A model as the row under the box says it, on the launcher's menu button and in a session alike
 * (his pick): the agent provider's mark, the model's name, and how hard it thinks as smaller, quieter
 * words on the line's middle, neither raised nor a badge.
 */
export function ModelWords({ logo, name, effort }: { logo?: string | undefined; name?: string | undefined; effort?: string | undefined }) {
  return (
    <>
      {logo !== undefined && <PackageLogo svg={logo} className="size-4" />}
      {name !== undefined && <span className="truncate font-medium text-foreground">{name}</span>}
      {effort !== undefined && <span className="mt-px shrink-0 text-xs leading-none text-muted-foreground">{effort}</span>}
    </>
  )
}

/**
 * The label for the current model: its name in the agent's own list, the id itself for a model the
 * list does not hold (the session is still given it, so it is said), or `undefined` when none is
 * known. Never the first model (#1143): it would name a model the agent does not pass.
 */
function modelLabel(agent: AgentOption | undefined, model: string | undefined): string | undefined {
  if (!model) return undefined
  return agent?.models.find(m => m.value === model)?.label ?? model
}

/** How hard the model may think: the levels it offers, the one in force, and the pick. */
export interface EffortChoice {
  /** The levels the picked model offers, in the agent's own order. Empty: the menu has no effort part. */
  levels: readonly DriverEffort[]
  /** The level in force, or `undefined` when none is picked. */
  level?: string | undefined
  /** Told the new level. */
  onChange: (level: string) => void
}

/** What the model's words say, for a reader and for the box's menu button's hover. */
function saidOf(current: AgentOption | undefined, model: string | undefined, levels: readonly DriverEffort[], level: string | undefined, defaulted = false): string {
  const named = modelLabel(current, model)
  // A model nobody picked is the agent's own default, which a new version of it can change: said, so a change is never a mystery.
  const why = named !== undefined && defaulted ? ` (${current?.label ?? 'the agent'}'s default)` : ''
  return `Agent provider: ${current?.label ?? ''} · Model: ${named ?? NOT_PICKED}${why}${levels.length > 0 || level !== undefined ? ` · Effort: ${level ?? NOT_PICKED}` : ''}`
}

/**
 * Models as a menu's items, the one picked ticked. One the account does not offer is greyed out
 * after a line, and says why in a tooltip (#2523): it takes the pointer, so its hover shows, and
 * no press.
 */
function ModelItems({ models, model, onModel }: { models: readonly ModelOption[]; model: string | undefined; onModel: (model: string) => void }) {
  const offered = models.filter(one => one.unoffered === undefined)
  const unoffered = models.filter(one => one.unoffered !== undefined)
  const content = (one: ModelOption) => (
    <>
      {one.mayTrain && <MayTrainMark />}
      {one.label}
      <MenuTick on={one.value === model} />
    </>
  )
  return (
    <>
      {offered.map(one => (
        <DropdownMenuItem key={one.value} onClick={() => onModel(one.value)} {...(one.mayTrain ? { 'aria-description': MAY_TRAIN } : {})}>
          {content(one)}
        </DropdownMenuItem>
      ))}
      {offered.length > 0 && unoffered.length > 0 && <DropdownMenuSeparator />}
      {unoffered.map(one => (
        <Tooltip key={one.value}>
          <TooltipTrigger render={<DropdownMenuItem disabled aria-description={one.unoffered} className="cursor-default data-[disabled]:pointer-events-auto" />}>{content(one)}</TooltipTrigger>
          <TooltipContent className="max-w-[22rem]">{one.unoffered}</TooltipContent>
        </Tooltip>
      ))}
    </>
  )
}

/** What a model marked {@link MayTrainMark} may do, in a few words: said under the models, and on each one's hover. */
const MAY_TRAIN = 'May use what you send to improve the model'

/** The mark of a model whose provider may learn from what is sent to it: the eye its row's note explains. A screen reader has it as the model's description. */
const MayTrainMark = () => <Eye className="size-3.5 shrink-0" aria-hidden />

/** The control under the message box: the launcher's pick, the session's said, the profile's. */
export function AgentControl(props: UiComposerControlProps) {
  if (props.in === 'session') return <SessionAgent {...props} />
  if (props.in === 'profile') return <ProfileAgents {...props} />
  return <PickAgent {...props} />
}

/**
 * The model and its level in the fewest words, as the box's menu button says them ("Opus 5.5 Low"),
 * after its agent provider's mark, and the account the session takes after a ring of how much of it is left, or
 * a person's icon before that is read: one icon an entry (#2501, #2674).
 */
function shortOf(name: string | undefined, level: string | undefined, logo: string | undefined, account: string | undefined, share: number | undefined): UiSaidEntry[] {
  return [
    ...(name !== undefined ? [{ words: level !== undefined ? `${name} ${level}` : name, ...(logo !== undefined ? { logo } : {}) }] : []),
    ...(account !== undefined ? [{ words: account, icon: UserRound, ...(share !== undefined ? { share } : {}) }] : []),
  ]
}

/** The account in the words of the box's menu button's hover: its name, and how much of it is left once read. */
function accountWords(name: string, left: string | undefined): string {
  return left === undefined ? name : `${name}, ${left}`
}

/** Under a session's pick that goes with its next message. */
const FROM_NEXT = 'From your next message on'

/**
 * In a session, say the agent and coding account from its record, and offer its model and effort
 * (#3004) and its Context (#2598): a pick goes with the next message, and the session goes on with
 * it from that message on, in the same conversation. The models are its agent provider's own: the
 * other agent could not open its conversation. A record with no Context is of a session from before
 * sessions were capped, which holds the full window.
 */
function SessionAgent({ projectId, codingAccount: on, options, recorded, onChange, busy, say }: UiComposerControlProps) {
  const host = useModuleHost()
  const { agents, loading } = useAgentsOffered(host)
  const slice = sliceOf(options)
  const { driver, model, effort } = slice
  const context = slice.context ?? 'full'
  const was = sliceOf(recorded ?? options)
  const kept = was.context ?? 'full'
  const agent = agents?.find(one => one.id === driver)
  const offered = agentOptions(agent !== undefined ? [agent] : [])[0]
  const levels = modelEfforts(agent, model)
  // A level nobody picked, which the record does not say (Claude Code says none of its own), is lit as the launcher lights it: the model's own here.
  const { byAgent: defaults } = useDefaults(host, projectId)
  const lit = effort ?? (agent !== undefined ? defaults?.[agent.id]?.efforts[listedId(agent, model) ?? model ?? ''] : undefined)
  const name = model !== undefined ? modelName(agent, model) : undefined
  const level = effort !== undefined ? effortLabel(effort) : undefined
  // The session's account: the one picked for its next message, else the one its record says it is on. Its row is found by that name
  // once the accounts are read, said as the launcher says it (the computer's own login by the agent's name for the person, not
  // "This computer"), and how full it is. The accounts it may take are its profile's few, where it names some.
  const list = agent?.list
  const shown = slice.account ?? on
  const { views, recheck } = useAllAccounts(host, list !== undefined && shown !== undefined)
  const all = list !== undefined ? views?.[list] : undefined
  const view = all && all.accounts.length > 0 ? startingOn(all, shown, slice[list as AccountsList], model) : undefined
  const row = shown !== undefined ? (view?.accounts.find(account => account.id === shown) ?? all?.accounts.find(account => account.id === shown)) : undefined
  const account = row?.name ?? shown
  const { left, share } = row ? accountUse(row) : { left: undefined, share: undefined }
  const standing = row && all && standingWords(row, all.now)
  const words = agent !== undefined ? `Agent provider: ${agent.label}${name !== undefined ? ` · Model: ${name}` : ''}${level !== undefined ? ` · Effort: ${level}` : ''}${account !== undefined ? ` · Account: ${accountWords(account, left)}` : ''}` : undefined
  const short = useMemo(() => (agent !== undefined && name !== undefined ? shortOf(name, level, agent.logo, account, share) : undefined), [agent, name, level, account, share])
  useEffect(() => say(words !== undefined ? { words, ...(short !== undefined ? { short } : {}) } : undefined), [say, words, short])
  // The same words as the launcher's, said and not offered; its model once its agent said which it runs.
  if (agent === undefined) {
    if (!loading || driver === undefined) return null
    return <LoadingRows labels={(['Agent provider', model !== undefined && 'Model', effort !== undefined && 'Effort', 'Context', on !== undefined && 'Account'] as const).filter(label => label !== false)} />
  }
  // A model picked keeps the effort where the new one offers it, else goes at its own default, as the launcher's does. The one it runs,
  // picked again, is no change, whichever of its ids the record names it by.
  const pickModel = (picked: string) => {
    const same = was.model !== undefined && listedId(agent, picked) === listedId(agent, was.model)
    onChange(withSlice(options, { ...slice, model: same ? was.model : picked, effort: effort !== undefined && modelEfforts(agent, picked).some(({ id }) => id === effort) ? effort : undefined }))
  }
  return (
    <>
      <SetupSaid
        icon={<Bot aria-hidden />}
        label="Agent provider"
        value={
          <span className="flex min-w-0 items-center gap-1.5">
            {agent.logo !== undefined && <PackageLogo svg={agent.logo} className="size-4" />}
            <span className="truncate">{agent.label}</span>
          </span>
        }
        tip="The agent provider can't be changed once a session has started"
      />
      {offered !== undefined && offered.models.length > 0 ? (
        <SetupRow icon={<Sparkles aria-hidden />} label="Model" {...(model !== was.model ? { note: FROM_NEXT } : {})}>
          <ModelRow models={offered.models} unoffered={offered.unoffered} model={listedId(agent, model) ?? model} busy={busy} onModel={pickModel} />
        </SetupRow>
      ) : (
        name !== undefined && (
          <SetupSaid
            icon={<Sparkles aria-hidden />}
            label="Model"
            value={
              <span className="flex min-w-0 items-center gap-1.5">
                <ModelWords name={name} effort={level} />
              </span>
            }
            tip={offered?.modelsNote ?? `${agent.label} lists no models`}
          />
        )
      )}
      {levels.length > 0 && (
        <SetupRow icon={<Gauge aria-hidden />} label="Effort" {...(model === was.model && effort !== was.effort ? { note: FROM_NEXT } : {})}>
          <Segmented size="sm" label="Effort" value={lit !== undefined && levels.some(({ id }) => id === lit) ? lit : null} disabled={busy} options={levels.map(({ id, description }) => ({ value: id, label: effortLabel(id), description }))} onChange={picked => onChange(withSlice(options, { ...slice, effort: picked }))} />
        </SetupRow>
      )}
      {!agent.fullWindowOnly && <ContextRow pick={context} window={modelWindow(agent, model)} modelName={name} busy={busy} {...(context !== kept ? { note: FROM_NEXT } : {})} onPick={pick => onChange(withSlice(options, { ...slice, context: pick }))} />}
      {/* Another of its agent's accounts goes with the next message, the same conversation going on on it (#3017). */}
      {/* A session on an account this computer does not have (it ran elsewhere) says it, as one with no other to go to. */}
      {view !== undefined && (view.ofProviders || sessionAccounts(view).length > 1) && sessionAccounts(view).some(one => one.id === (on ?? shown)) ? (
        <AgentAccountsRow view={view} value={shown} busy={busy} {...(slice.account !== was.account ? { note: FROM_NEXT } : {})} onPick={picked => onChange(withSlice(options, { ...slice, account: picked }))} onRecheck={recheck} />
      ) : (
        account !== undefined && (
          <SetupSaid
            icon={<UserRound aria-hidden />}
            label="Account"
            value={
              <span className="flex min-w-0 items-center gap-1.5">
                <AccountRing account={row} />
                <span className="truncate">{account}</span>
              </span>
            }
            tip={`${standing !== undefined ? `${standing}. ` : ''}At its usage limit, the session continues on another account, if there is one`}
          />
        )
      )}
    </>
  )
}

/**
 * How much conversation a session holds (Dani's ask, 2026-12-03; #2598): its cap, a press whose menu
 * holds the caps under the model's window, at which its agent compacts the conversation (less usage,
 * better answers, faster); or the model's full window. What is lit is what the session gets: a cap
 * at or above the window is its full window, the pick kept. A cap the menu does not list (a session's
 * `--context`, a profile's) is read on the press, lit, and ticked in none. A model under the
 * smallest cap has none to offer: the press is greyed out, its hover saying why.
 */
function ContextRow({ pick, window, modelName, busy, note, onPick }: { pick: ContextPick; window: number | undefined; modelName: string | undefined; busy: boolean; note?: string | undefined; onPick: (pick: ContextPick) => void }) {
  const caps = capsUnder(window)
  const full = holdsFullWindow(pick, window)
  const cap = full ? DEFAULT_CONTEXT_CAP : (pick as number)
  const none = caps.length === 0 && window !== undefined ? `${modelName ?? 'The model'} holds only ${capWords(window)} tokens: there is no smaller size to pick` : undefined
  const press = (
    <DropdownMenuTrigger
      type="button"
      disabled={busy || none !== undefined}
      aria-label={`Context size: ${capWords(cap)}`}
      {...(!full ? { 'data-checked': '' } : {})}
      {...(none !== undefined ? { title: none } : {})}
      className={cn(segmentClass('sm'), 'gap-1 data-[disabled]:pointer-events-auto', full && 'data-[popup-open]:bg-transparent data-[popup-open]:text-foreground')}
    >
      {capWords(cap)}
      <ChevronDown className="size-3.5 shrink-0" aria-hidden />
    </DropdownMenuTrigger>
  )
  return (
    <SetupRow icon={<Shrink aria-hidden />} label="Context" {...(note !== undefined ? { note } : {})}>
      <Segmented
        size="sm"
        label="Context"
        value={full ? 'full' : null}
        disabled={busy}
        options={[{ value: 'full', label: FULL_WINDOW, description: `Uses ${fullWindowWords(window)} before the agent compacts the conversation` }]}
        onChange={() => onPick('full')}
        lead={
          <DropdownMenu>
            {press}
            <DropdownMenuContent align="start">
              <CapItems caps={caps} pick={full ? undefined : pick} onPick={onPick} />
            </DropdownMenuContent>
          </DropdownMenu>
        }
      />
    </SetupRow>
  )
}

/** The agent providers, one press each (his pick A, 2026-11-27); one not installed here is greyed out, its hover saying so. */
function AgentRow({ label, agents, current, busy, onAgent }: { label: string; agents: AgentOption[]; current: AgentOption | undefined; busy: boolean; onAgent: (driver: string) => void }) {
  return (
    <SetupRow icon={<Bot aria-hidden />} label={label}>
      <Segmented
        size="sm"
        label={label}
        value={current?.value ?? null}
        disabled={busy}
        options={agents.map(agent => ({
          value: agent.value,
          label: agent.label,
          ...(agent.logo !== undefined ? { icon: <PackageLogo svg={agent.logo} className="size-3.5" /> } : {}),
          ...(agent.missing ? { description: agent.modelsNote, disabled: true } : {}),
        }))}
        onChange={onAgent}
      />
    </SetupRow>
  )
}

/** The press that installs each agent provider not on this computer, under the row they are picked in; no row where there is none. `onInstalled` reads the agents again. */
function InstallRow({ agents, onInstalled }: { agents: AgentOption[]; onInstalled: () => void }) {
  const host = useModuleHost()
  const missing = agents.filter(agent => agent.missing).map(agent => agent.value)
  if (missing.length === 0) return null
  return (
    <SetupRow icon={<Download aria-hidden />} label="Not installed">
      <InstallMissing missing={missing} onInstalled={onInstalled} host={host} />
    </SetupRow>
  )
}

/** What is said under an agent's models: how many of its own the account is offered, and what the marked ones may do. */
function modelsNote(agent: AgentOption | undefined): ReactNode {
  const marked = agent?.models.some(one => one.mayTrain) ?? false
  if (!marked) return agent?.fewerNote
  return (
    <>
      {agent?.fewerNote !== undefined && <>{agent.fewerNote} </>}
      <Eye className="mr-1 inline size-3.5 align-[-0.2em]" aria-hidden />
      {MAY_TRAIN}
    </>
  )
}

/** An agent provider's models and the picked model's levels, each a row of segments, one press each. */
function ModelRows({ agent, model, effort, busy, onModel }: { agent: AgentOption | undefined; model: string | undefined; effort: EffortChoice; busy: boolean; onModel: (model: string) => void }) {
  const level = effort.level
  const note = modelsNote(agent)
  return (
    <>
      <SetupRow icon={<Sparkles aria-hidden />} label="Model" {...(note !== undefined ? { note } : {})}>
        {agent && agent.models.length > 0 ? <ModelRow models={agent.models} unoffered={agent.unoffered} model={model} busy={busy} onModel={onModel} /> : <span className="text-sm text-muted-foreground">{agent?.modelsNote}</span>}
      </SetupRow>
      {effort.levels.length > 0 && (
        <SetupRow icon={<Gauge aria-hidden />} label="Effort">
          <Segmented
            size="sm"
            label="Effort"
            value={level !== undefined && effort.levels.some(({ id }) => id === level) ? level : null}
            disabled={busy}
            options={effort.levels.map(({ id, description }) => ({ value: id, label: effortLabel(id), description }))}
            onChange={effort.onChange}
          />
        </SetupRow>
      )}
    </>
  )
}

/**
 * The models (his pick A, 2026-12-01): four or fewer all in view; of more, the newest of
 * each family in view, the others under More, whose press says the model while it is one of them.
 * The ones the account does not offer are greyed out after them, their hover saying why (#2523).
 */
function ModelRow({ models, unoffered, model, busy, onModel }: { models: AgentOption['models']; unoffered: AgentOption['unoffered']; model: string | undefined; busy: boolean; onModel: (model: string) => void }) {
  const { newest, more } = newestAndMore(models, unoffered)
  const start = sharedStart([...models, ...unoffered])
  const short = (label: string): string => label.slice(start.length)
  const picked = more.find(one => one.value === model)
  return (
    <Segmented
      size="sm"
      label="Model"
      value={newest.some(one => one.value === model) ? (model ?? null) : null}
      disabled={busy}
      options={newest.map(one => ({
        value: one.value,
        label: short(one.label),
        ...(one.mayTrain ? { icon: <MayTrainMark /> } : {}),
        ...(one.unoffered !== undefined ? { description: start !== '' ? `${one.label}: ${one.unoffered}` : one.unoffered, disabled: true } : one.mayTrain ? { description: `${one.label}: ${MAY_TRAIN.toLowerCase()}` } : start !== '' ? { description: one.label } : {}),
      }))}
      onChange={onModel}
      {...(more.length > 0
        ? {
            more: (
              <DropdownMenu>
                <DropdownMenuTrigger type="button" disabled={busy} aria-label={picked ? `More models, ${picked.label} picked` : 'More models'} {...(picked ? { 'data-checked': '' } : {})} className={cn(segmentClass('sm'), 'gap-1', !picked && 'data-[popup-open]:bg-transparent data-[popup-open]:text-foreground')}>
                  {picked?.mayTrain && <MayTrainMark />}
                  {picked ? short(picked.label) : 'More'}
                  <ChevronDown className="size-3.5 shrink-0" aria-hidden />
                </DropdownMenuTrigger>
                <DropdownMenuContent align="end">
                  <ModelItems models={more} model={model} onModel={onModel} />
                </DropdownMenuContent>
              </DropdownMenu>
            ),
          }
        : {})}
    />
  )
}

/** The rows, by their labels, each with its icon. */
const ROW_ICONS = { 'Agent provider': Bot, 'Default agent provider': Bot, Model: Sparkles, Effort: Gauge, Context: Shrink, Account: UserRound }

/** The rows named by `labels` while what they pick from is read, in the order they are drawn in once it is. */
function LoadingRows({ labels }: { labels: readonly (keyof typeof ROW_ICONS)[] }) {
  return labels.map(label => {
    const Icon = ROW_ICONS[label]
    return <SetupLoading key={label} icon={<Icon aria-hidden />} label={label} />
  })
}

/** How long the launcher's line waits for the accounts before it says the agent, model and effort without them. */
export const ACCOUNTS_WAIT_MS = 2_000

/** Whether `ms` passed while `waiting`: true from then on. */
function useLater(ms: number, waiting: boolean): boolean {
  const [past, setPast] = useState(false)
  useEffect(() => {
    if (!waiting || past) return
    const timer = setTimeout(() => setPast(true), ms)
    return () => clearTimeout(timer)
  }, [ms, waiting, past])
  return past
}

/** The effort a pick of `model` goes at: the one picked, where the model offers it, else none, so the model's own. */
function effortOn(agent: AgentOffered | undefined, model: string, effort: string | undefined): string | undefined {
  return effort !== undefined && modelEfforts(agent, model).some(({ id }) => id === effort) ? effort : undefined
}

/** In the launcher: the rows, each a pick for the session about to start. */
function PickAgent({ projectId, options, defaults: under, onChange, busy, say }: UiComposerControlProps) {
  const host = useModuleHost()
  const own = sliceOf(options)
  // What is picked here over what the session's profile has.
  const held = profileSliceOf(under ?? {})
  const { agents: offered, loading: agentsLoading, reload: reloadAgents } = useAgentsOffered(host, agentOver(own, held))
  const agents = agentOptions(offered)
  const { byAgent, loading: defaultsLoading, reload: reloadDefaults } = useDefaults(host, projectId)
  const driver = own.driver ?? held.driver
  const agent = offered?.find(one => one.id === driver) ?? offered?.[0]
  const slice = agentOver(own, held, agent?.id)
  const current = agents.find(one => one.value === agent?.id)
  const on = agent ? inForce(slice, byAgent?.[agent.id] ?? { efforts: {} }) : slice
  const levels = modelEfforts(agent, on.model)
  const level = on.effort !== undefined ? effortLabel(on.effort) : undefined
  const { views, known: accountsKnown, recheck } = useAllAccounts(host, true, true)
  // Its accounts as the session tries them; none to pick for an agent not installed here.
  const list = current?.missing ? undefined : current?.list
  const all = list !== undefined ? views?.[list] : undefined
  const view = all && all.accounts.length > 0 ? startingOn(all, slice.account, slice[list as AccountsList], on.model) : undefined
  // The rows are drawn once what they pick from and what is lit in them are read, the Account row loading until the accounts are.
  const loading = under === undefined || agentsLoading || defaultsLoading
  const ready = !loading && agents.length > 0
  const accountsLoading = loading || (list !== undefined && !accountsKnown)
  // The launcher's line says the model and the account in one step: once the accounts are read, so the account is not added to what is already said.
  // A read of them that fails, or has not answered in a moment, waits no longer: the agent, model and effort are said, the account added once it comes.
  const waitedLong = useLater(ACCOUNTS_WAIT_MS, !accountsKnown)
  const said = ready && (accountsKnown || waitedLong) ? saidOf(current, on.model, levels, level, slice.model === undefined) : undefined
  const name = modelLabel(current, on.model)
  // The account the session takes, on the launcher's line, one too: its ring says how full it is, which matters most where no other takes over at its limit (#2776).
  const account = firstAccount(view)
  const words = said !== undefined && account !== undefined ? `${said} · Account: ${accountWords(account.name, account.left)}` : said
  const logo = current?.logo
  const short = useMemo(() => shortOf(name, level, logo, account?.name, account?.share), [name, level, logo, account?.name, account?.share])
  useEffect(() => say(words !== undefined ? { words, ...(short.length > 0 ? { short } : {}) } : undefined), [words, short, say])
  if (!loading && !ready) return null
  // A pick names its agent, whose model, effort and account they are: with it, the model and the effort picked under it.
  const change = (next: Change<AgentDriverOptions>): void => onChange(withSlice(options, { ...own, driver: agent?.id, model: slice.model, effort: slice.effort, ...next }))
  // Another agent is on what the profile has it start on, else what it runs by itself.
  const switchAgent = (driver: string): void => {
    const { driver: _driver, model: _model, effort: _effort, account: _account, ...rest } = own
    onChange(withSlice(options, driver === held.driver ? rest : { ...rest, driver }))
  }
  return (
    <>
      {ready ? (
        <>
          <AgentRow label="Agent provider" agents={agents} current={current} busy={busy} onAgent={switchAgent} />
          <InstallRow agents={agents} onInstalled={() => void Promise.all([reloadAgents(), reloadDefaults()])} />
          {/* Keep the model in force when explicitly picking its effort. */}
          <ModelRows agent={current} model={on.model} effort={{ levels, level: on.effort, onChange: effort => change({ model: on.model, effort }) }} busy={busy} onModel={model => change({ model, effort: effortOn(agent, model, slice.effort) })} />
          {!agent?.fullWindowOnly && <ContextRow pick={slice.context ?? DEFAULT_CONTEXT_CAP} window={modelWindow(agent, on.model)} modelName={name} busy={busy} onPick={context => change({ context })} />}
        </>
      ) : (
        <LoadingRows labels={['Agent provider', 'Model', 'Effort', 'Context']} />
      )}
      {/* The agent's accounts, where it has more than none. Beside the rows over it, not in them, so its icon turns on as they come in. */}
      {accountsLoading ? (
        <SetupLoading icon={<UserRound aria-hidden />} label="Account" />
      ) : (
        view && (
          <AgentAccountsRow
            view={view}
            automatic={isAutomatic(view, slice.account)}
            busy={busy}
            onPick={account => change({ account: accountPicked(account, agent && held.agents?.[agent.id]?.account) })}
            add={{ href: host.settingsHref(ACCOUNTS_SETTINGS), onGo: () => host.openSettings(ACCOUNTS_SETTINGS) }}
            onRecheck={recheck}
          />
        )
      )}
    </>
  )
}

/**
 * In a profile's editor (Rom's pick A, #3232): the agent provider its sessions start on, then each
 * installed agent's rows, whichever that is, so what a session switched to another agent starts on
 * is in view and set without a change of the first. A pick here is over Default's.
 */
function ProfileAgents({ options, defaults: under, onChange, busy }: UiComposerControlProps) {
  const host = useModuleHost()
  const own = profileSliceOf(options)
  const held = profileSliceOf(under ?? {})
  const slice = profileAgentOver(own, held)
  const { agents: offered, loading: agentsLoading, reload: reloadAgents } = useAgentsOffered(host)
  const { byAgent, loading: defaultsLoading, reload: reloadDefaults } = useDefaults(host, undefined)
  if (under === undefined || agentsLoading || defaultsLoading) return <LoadingRows labels={['Default agent provider', 'Context']} />
  const agents = agentOptions(offered)
  if (agents.length === 0) return null
  const agent = offered?.find(one => one.id === slice.driver) ?? offered?.[0]
  const model = agent && inForce(slice.agents?.[agent.id] ?? {}, byAgent?.[agent.id] ?? { efforts: {} }).model
  const change = (next: Change<ProfileAgentOptions>): void => onChange(withSlice(options, { ...own, ...next }))
  return (
    <>
      <AgentRow label="Default agent provider" agents={agents} current={agents.find(one => one.value === agent?.id)} busy={busy} onAgent={driver => change({ driver: driver === held.driver ? undefined : driver })} />
      <InstallRow agents={agents} onInstalled={() => void Promise.all([reloadAgents(), reloadDefaults()])} />
      {agents
        .filter(one => !one.missing)
        .map(one => {
          const list = one.list as AccountsList | undefined
          return (
            <AgentGroup
              key={one.value}
              id={one.value}
              label={one.label}
              logo={one.logo}
              picks={slice.agents?.[one.value] ?? {}}
              under={held.agents?.[one.value]?.account}
              defaults={byAgent?.[one.value] ?? { efforts: {} }}
              busy={busy}
              onPick={next => change({ agents: { ...own.agents, [one.value]: changed<AgentPicks>({ ...own.agents?.[one.value], ...next }) } })}
              {...(list !== undefined ? { list, only: slice[list] ?? [], onOnly: (accounts: string[]) => change({ [list]: accounts.length > 0 || held[list] !== undefined ? accounts : undefined }) } : {})}
            />
          )
        })}
      <ContextRow pick={slice.context ?? DEFAULT_CONTEXT_CAP} window={modelWindow(agent, model)} modelName={model !== undefined ? modelName(agent, model) : undefined} busy={busy} onPick={context => change({ context })} />
    </>
  )
}

/** One agent provider's rows in a profile's editor: the model, the effort and the account its sessions start on, and the accounts of its `list` they may take (`only`). */
function AgentGroup({ id, label, logo, picks, under, defaults, busy, onPick, list, only = [], onOnly = () => {} }: { id: string; label: string; logo: string | undefined; picks: AgentPicks; /** The account Default starts it on, beneath the profile's. */ under: string | undefined; defaults: AgentDefaults; busy: boolean; onPick: (picks: Change<AgentPicks>) => void; list?: string; only?: readonly string[]; onOnly?: (accounts: string[]) => void }) {
  const host = useModuleHost()
  // The models are those of the account it starts on.
  const { agents: offered } = useAgentsOffered(host, { driver: id, ...(picks.account !== undefined ? { account: picks.account } : {}) })
  const agent = offered?.find(one => one.id === id)
  const current = agentOptions(agent !== undefined ? [agent] : [])[0]
  const on = inForce(picks, defaults)
  const { views, known, recheck } = useAllAccounts(host, true, true)
  const all = list !== undefined ? views?.[list] : undefined
  const view = all && all.accounts.length > 0 ? startingOn(all, picks.account, only, on.model) : undefined
  return (
    <SetupGroup label={label} {...(logo !== undefined ? { icon: <PackageLogo svg={logo} className="size-4" /> } : {})}>
      {current === undefined ? (
        <LoadingRows labels={['Model', 'Effort']} />
      ) : (
        <ModelRows
          agent={current}
          model={on.model}
          // Keep the model in force when explicitly picking its effort.
          effort={{ levels: modelEfforts(agent, on.model), level: on.effort, onChange: effort => onPick({ model: on.model, effort }) }}
          busy={busy}
          onModel={model => onPick({ model, effort: effortOn(agent, model, picks.effort) })}
        />
      )}
      {list !== undefined && !known ? <SetupLoading icon={<UserRound aria-hidden />} label="Account" /> : view && <AgentAccountsRow view={view} automatic={isAutomatic(view, picks.account)} busy={busy} onPick={account => onPick({ account: accountPicked(account, under) })} onRecheck={recheck} />}
      {list !== undefined && <ProfileAccounts label={label} list={list} picked={only} busy={busy} onChange={onOnly} />}
    </SetupGroup>
  )
}

/** A profile's accounts of one agent's list, as the profile's editor picks them. */
function ProfileAccounts({ label, list, picked, busy, onChange }: { label: string; list: string; picked: readonly string[]; busy: boolean; onChange: (accounts: string[]) => void }) {
  const view = useAccounts(useModuleHost(), list)
  const set = new Set(picked)
  return (
    <AccountPicks
      label={label}
      accounts={view?.accounts ?? []}
      picked={set}
      busy={busy}
      onTick={(id, on) => onChange(on ? [...new Set([...picked, id])] : picked.filter(one => one !== id))}
      onAll={() => onChange([])}
    />
  )
}

/**
 * An agent provider's accounts to pick from, a line of the profile's form whose list ticks them:
 * "Every account, also new ones", ticked while none is picked, is every one of this computer's,
 * also one added later; one or more ticked, those alone. This
 * computer's own login, signed out, is offered only while it is picked, and says so.
 */
export function AccountPicks({ label, accounts: all, picked, busy, onTick, onAll }: { label: string; accounts: readonly AccountRow[]; picked: Set<string>; busy: boolean; onTick: (id: string, on: boolean) => void; onAll: () => void }) {
  const accounts = all.filter(account => !account.signedOut || picked.has(account.id))
  if (accounts.length === 0) return null
  const nameOf = (account: AccountRow) => (account.signedOut ? `${account.name}, signed out` : account.name)
  const value = picked.size === 0 ? 'Every account' : accounts.filter(account => picked.has(account.id)).map(nameOf).join(', ') || [...picked].join(', ')
  return (
    <SetupLine icon={<Users aria-hidden />} label={`${label} accounts`} value={value} disabled={busy} className="w-72">
      <DropdownMenuGroup>
        <DropdownMenuLabel className="font-normal">{picked.size === 0 ? `Sessions can use every ${label} account on this computer, and switch to another at a usage limit.` : 'Sessions use only the ticked accounts. On a computer that has none of them, they do not start.'}</DropdownMenuLabel>
        {/* Left by ticking an account, as a radio is left by picking another. */}
        <DropdownMenuCheckboxItem checked={picked.size === 0} onCheckedChange={checked => checked && onAll()} aria-label={`Every ${label} account, also new ones`}>
          Every account, also new ones
        </DropdownMenuCheckboxItem>
        {accounts.map(account => (
          <DropdownMenuCheckboxItem key={account.id} checked={picked.has(account.id)} onCheckedChange={checked => onTick(account.id, checked)} aria-label={`${label} account ${nameOf(account)}`}>
            <span className="truncate">{nameOf(account)}</span>
          </DropdownMenuCheckboxItem>
        ))}
      </DropdownMenuGroup>
    </SetupLine>
  )
}
