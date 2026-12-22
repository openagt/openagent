import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { Bot, ChevronDown, Gauge, Shrink, Sparkles, UserRound, Users } from 'lucide-react'
import { DEFAULT_CONTEXT_CAP, capWords, capsUnder, holdsFullWindow, type AgentDriverOptions, type ContextPick, type RunOptions } from '@openagt/hooks'
import {
  MenuTick,
  DropdownMenu,
  DropdownMenuCheckboxItem,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuSub,
  DropdownMenuSubContent,
  DropdownMenuSubTrigger,
  DropdownMenuTrigger,
  Facts,
  PackageLogo,
  SETUP_PICK_CLASS,
  Segmented,
  SetupLine,
  SetupRow,
  SetupSaid,
  Tooltip,
  TooltipContent,
  TooltipTrigger,
  cn,
  effortLabel,
  segmentClass,
  useModuleHost,
  useAction,
  type UiComposerControlProps,
  type UiSaidEntry,
  ACCOUNTS_SETTINGS,
  CapItems,
  FULL_WINDOW,
  fullWindowWords,
} from '@openagt/ui/module'
import { inForce } from '../src/in-force.js'
import { AgentAccountsRow } from './AgentAccounts.js'
import { accountUse, firstAccount, useAccounts, useAllAccounts, type AccountRow, type AccountUse } from './accounts.js'
import { agentOptions, listedId, modelEfforts, modelName, modelWindow, newestAndMore, sharedStart, type AgentOption, type ModelOption } from './models.js'
import { useAgentsOffered, useDefaults, usePicked } from './reads.js'

// The coding agent, its model and how hard it thinks (#650/#656/#658), as the "Agent" part of the
// one menu under the message box (`composer.control` at `agent`, his pick A, 2026-11-27): a row each,
// every choice in view, one press each. The models are the picked agent's own, so an incompatible
// pair (Codex with a Claude model) can't be chosen, and the levels the picked model's own. In the
// launcher, a row of the agent's accounts on this computer after them, the one its runs take first
// lit: who runs it is picked where what runs is. The menu's button says the model and the level ("Opus 5.5 Low"), then the account by a ring of how full it is.
//
// Never "Default" (his ask, 2026-12-01), which names nothing: where nothing is picked, the model and
// the level the next run is on are lit, as its start reads them (`../src/in-force.ts`).
//
// In the launcher a pick is the next run's, and the one every next run on this computer is on (the
// catalog's `PICKED_AGENT`, which a run reads where its options name no agent). In a session it says
// what the run's record keeps, and offers its model and effort among its coding agent's own (#3004),
// its Context too: a pick goes with the next message. In a profile's editor it is the profile's: its
// agent and model in one menu, and the accounts its runs take.

/** What is said where no model, or no level, is picked, and none is known: in a profile that leaves it to the launcher. */
const NOT_PICKED = 'Not picked'

/** agent-driver's slice of the options. */
function sliceOf(options: RunOptions): AgentDriverOptions {
  return options['agent-driver'] ?? {}
}

/** agent-driver's slice as a change makes it: a part set to `undefined` is taken out. */
type SliceChange = { [K in keyof AgentDriverOptions]?: AgentDriverOptions[K] | undefined }

/** The options with agent-driver's slice changed, an empty one left out. */
function withSlice(options: RunOptions, slice: SliceChange): RunOptions {
  const { 'agent-driver': _was, ...rest } = options
  const kept = Object.fromEntries(Object.entries(slice).filter(([, value]) => value !== undefined && value !== '' && !(Array.isArray(value) && value.length === 0))) as AgentDriverOptions
  return Object.keys(kept).length > 0 ? { ...rest, 'agent-driver': kept } : rest
}

/**
 * A model as the row under the box says it, on the launcher's menu button and in a session alike
 * (his pick): the coding agent's mark, the model's name, and how hard it thinks as smaller, quieter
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

/** An agent of the launcher's rows, with its accounts on this computer. */
export interface MenuAgent extends AgentOption {
  /** The account its runs take first on this computer, said on the box's line: a name and how full it is ("16%"). */
  account?: ({ name: string } & AccountUse) | undefined
  /** Its Account row, under its models: which one is first, and adding one. */
  accounts?: ReactNode
}

/**
 * The label for the current model: its name in the agent's own list, the id itself for a model the
 * list does not hold (the run is still given it, so the trigger says what is sent), or `undefined`
 * when nothing is pinned. Never the first model (#1143): the trigger would name a model the agent
 * does not pass.
 */
function modelLabel(agent: AgentOption | undefined, model: string | undefined): string | undefined {
  if (!model) return undefined
  return agent?.models.find(m => m.value === model)?.label ?? model
}

/** How hard the model may think: the levels it offers, the one in force, and the pick. */
export interface EffortChoice {
  /** The levels the picked model offers, in the agent's own order. Empty: the menu has no effort part. */
  levels: readonly string[]
  /** The level in force, or `undefined` when none is picked. */
  level?: string | undefined
  /** Told the new level, or `undefined` when the pick is cleared back to the agent's default. */
  onChange: (level: string | undefined) => void
}

/** What the model's words say, for a reader and for the box's menu button's hover. */
function saidOf(current: AgentOption | undefined, model: string | undefined, levels: readonly string[], level: string | undefined, defaulted = false): string {
  const named = modelLabel(current, model)
  // A model nobody picked is the agent's own default, which a new version of it can change: said, so a change is never a mystery.
  const why = named !== undefined && defaulted ? ` (${current?.label ?? 'the agent'}'s default: none picked)` : ''
  return `Coding agent: ${current?.label ?? ''} · Model: ${named ?? NOT_PICKED}${why}${levels.length > 0 || level !== undefined ? ` · Effort: ${level ?? NOT_PICKED}` : ''}`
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
      {one.label}
      <MenuTick on={one.value === model} />
    </>
  )
  return (
    <>
      {offered.map(one => (
        <DropdownMenuItem key={one.value} onClick={() => onModel(one.value)}>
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

export function AgentMenu({
  agents,
  driver,
  model,
  onChange,
  effort,
  busy,
}: {
  agents: MenuAgent[]
  /** The agent picked; the first when none is. */
  driver: string | undefined
  model: string | undefined
  /** Set the agent and model together (a model is always picked within its agent). */
  onChange: (driver: string, model: string) => void
  effort?: EffortChoice | undefined
  busy: boolean
}) {
  const current = agents.find(a => a.value === driver) ?? agents[0]
  const picked = current?.value
  const currentModelLabel = modelLabel(current, model)
  const levels = effort?.levels ?? []
  // A level the model does not offer is still what a run would be given, so it is said rather than
  // silently read as the default.
  const level = effort?.level !== undefined ? effortLabel(effort.level) : undefined
  // Spelled out rather than left to the rendered text (#1143): with no model pinned the trigger is
  // a mark and a chevron, which names nothing at all to a screen reader.
  const said = saidOf(current, model, levels, level)
  return (
    <DropdownMenu>
      <Tooltip>
        <TooltipTrigger render={<DropdownMenuTrigger type="button" disabled={busy} aria-label={said} className={SETUP_PICK_CLASS} />}>
          {/* The model by its name, "Not picked" where none is: the button never says nothing but a mark. */}
          <ModelWords logo={current?.logo} name={current?.logo !== undefined ? (currentModelLabel ?? NOT_PICKED) : [current?.label, currentModelLabel ?? NOT_PICKED].join(' ')} effort={level} />
          <ChevronDown className="size-3.5 shrink-0 text-muted-foreground" aria-hidden />
        </TooltipTrigger>
        <TooltipContent>{said}</TooltipContent>
      </Tooltip>
      <DropdownMenuContent align="end">
        <DropdownMenuGroup>
          <DropdownMenuLabel>Coding agent</DropdownMenuLabel>
          {agents.map(a => (
            <DropdownMenuSub key={a.value}>
              {/* The tick at the row's end, as every menu's (his pick, 2026-11-27): before the way into its models. */}
              <DropdownMenuSubTrigger>
                {a.logo !== undefined && <PackageLogo svg={a.logo} className="size-4" />}
                <span className="flex-1">{a.label}</span>
                <MenuTick on={a.value === picked} />
              </DropdownMenuSubTrigger>
              <DropdownMenuSubContent className="min-w-[15rem]">
                {a.models.length === 0 && <DropdownMenuItem disabled>{a.modelsNote}</DropdownMenuItem>}
                <ModelItems models={[...a.models, ...a.unoffered]} model={a.value === picked ? model : undefined} onModel={m => onChange(a.value, m)} />
              </DropdownMenuSubContent>
            </DropdownMenuSub>
          ))}
        </DropdownMenuGroup>
        {levels.length > 0 && (
          <>
            <DropdownMenuSeparator />
            <DropdownMenuGroup>
              <DropdownMenuLabel>Effort</DropdownMenuLabel>
              <DropdownMenuItem onClick={() => effort!.onChange(undefined)}>
                {NOT_PICKED}
                <MenuTick on={effort?.level === undefined} />
              </DropdownMenuItem>
              {levels.map(one => (
                <DropdownMenuItem key={one} onClick={() => effort!.onChange(one)}>
                  {effortLabel(one)}
                  <MenuTick on={effort?.level === one} />
                </DropdownMenuItem>
              ))}
            </DropdownMenuGroup>
          </>
        )}
      </DropdownMenuContent>
    </DropdownMenu>
  )
}

/** The launcher's agents, each with its accounts on this computer where it has a list of them: none for an agent not installed here, which has none to pick. */
function useMenuAgents(agents: AgentOption[], on: boolean, busy: boolean): { agents: MenuAgent[]; known: boolean } {
  const host = useModuleHost()
  const { views, known, pick, recheck } = useAllAccounts(host, on, true)
  const menuAgents = agents.map(agent => {
    const view = agent.list !== undefined ? views?.[agent.list] : undefined
    if (!view || view.accounts.length === 0 || agent.missing) return agent
    return {
      ...agent,
      account: firstAccount(view),
      accounts: <AgentAccountsRow view={view} busy={busy} onPick={account => void pick(agent.list!, account)} addHref={host.settingsHref(ACCOUNTS_SETTINGS)} onAdd={() => host.openSettings(ACCOUNTS_SETTINGS)} onRecheck={recheck} />,
    }
  })
  return { agents: menuAgents, known }
}

/** The control under the message box: the launcher's pick, the session's said, the profile's. */
export function AgentControl(props: UiComposerControlProps) {
  if (props.in === 'session') return <SessionAgent {...props} />
  return <PickAgent {...props} />
}

/**
 * The model and its level in the fewest words, as the box's menu button says them ("Opus 5.5 Low"),
 * after its coding agent's mark, and the account the run takes after a ring of how full it is, or
 * a person's icon before that is read: one icon an entry (#2501, #2674).
 */
function shortOf(name: string | undefined, level: string | undefined, logo: string | undefined, account: string | undefined, share: number | undefined): UiSaidEntry[] {
  return [
    ...(name !== undefined ? [{ words: level !== undefined ? `${name} ${level}` : name, ...(logo !== undefined ? { logo } : {}) }] : []),
    ...(account !== undefined ? [{ words: account, icon: UserRound, ...(share !== undefined ? { share } : {}) }] : []),
  ]
}

/** The account in the words of the box's menu button's hover: its name, and how full it is once read. */
function accountWords(name: string, percent: string | undefined): string {
  return percent === undefined ? name : percent === 'limited' ? `${name}, limited` : `${name}, ${percent} used`
}

/** Under a session's pick that goes with its next message. */
const FROM_NEXT = 'From your next message on'

/**
 * In a session, say the agent and coding account from its record, and offer its model and effort
 * (#3004) and its Context (#2598): a pick goes with the next message, and the session goes on with
 * it from that message on, in the same conversation. The models are its coding agent's own: the
 * other agent could not open its conversation. A record with no Context is of a run from before
 * sessions were capped, which holds the full window.
 */
function SessionAgent({ projectId, codingAccount: on, options, recorded, onChange, busy, say }: UiComposerControlProps) {
  const host = useModuleHost()
  const agents = useAgentsOffered(host)
  const slice = sliceOf(options)
  const { driver, model, effort } = slice
  const context = slice.context ?? 'full'
  const was = sliceOf(recorded ?? options)
  const kept = was.context ?? 'full'
  const agent = agents?.find(one => one.id === driver)
  const offered = agentOptions(agent !== undefined ? [agent] : [])[0]
  const levels = modelEfforts(agent, model)
  // A level nobody picked, which the record does not say (Claude Code says none of its own), is lit as the launcher lights it: the model's own here.
  const defaults = useDefaults(host, projectId)
  const lit = effort ?? (agent !== undefined ? defaults?.[agent.id]?.efforts[listedId(agent, model) ?? model ?? ''] : undefined)
  const name = model !== undefined ? modelName(agent, model) : undefined
  const level = effort !== undefined ? effortLabel(effort) : undefined
  // The session's account, its row found by the name the record keeps: once the accounts are read, said as the launcher says it
  // (the computer's own login by the agent's name for the person, not "This computer"), and how full it is.
  const { view } = useAccounts(host, agent?.list, on !== undefined)
  const row = on !== undefined ? view?.accounts.find(account => account.id === on) : undefined
  const account = row?.name ?? on
  const { percent, share } = row ? accountUse(row) : { percent: undefined, share: undefined }
  const words = agent !== undefined ? `Coding agent: ${agent.label}${name !== undefined ? ` · Model: ${name}` : ''}${level !== undefined ? ` · Effort: ${level}` : ''}${account !== undefined ? ` · Account: ${accountWords(account, percent)}` : ''}` : undefined
  const short = useMemo(() => (agent !== undefined && name !== undefined ? shortOf(name, level, agent.logo, account, share) : undefined), [agent, name, level, account, share])
  useEffect(() => say(words !== undefined ? { words, ...(short !== undefined ? { short } : {}) } : undefined), [say, words, short])
  // The same words as the launcher's, said and not offered; its model once its agent said which it runs.
  if (agent === undefined) return null
  // A model picked keeps the effort where the new one offers it, else goes at its own default, as the launcher's does. The one it runs,
  // picked again, is no change, whichever of its ids the record names it by.
  const pickModel = (picked: string) => {
    const same = was.model !== undefined && listedId(agent, picked) === listedId(agent, was.model)
    onChange(withSlice(options, { ...slice, model: same ? was.model : picked, effort: effort !== undefined && modelEfforts(agent, picked).includes(effort) ? effort : undefined }))
  }
  return (
    <>
      <SetupSaid
        icon={<Bot aria-hidden />}
        label="Coding agent"
        value={
          <span className="flex min-w-0 items-center gap-1.5">
            {agent.logo !== undefined && <PackageLogo svg={agent.logo} className="size-4" />}
            <span className="truncate">{agent.label}</span>
          </span>
        }
        tip="A session keeps the coding agent it started with: another could not open its conversation"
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
          <Segmented size="sm" label="Effort" value={lit !== undefined && levels.includes(lit) ? lit : null} disabled={busy} options={levels.map(one => ({ value: one, label: effortLabel(one) }))} onChange={picked => onChange(withSlice(options, { ...slice, effort: picked }))} />
        </SetupRow>
      )}
      <ContextRow pick={context} window={modelWindow(agent, model)} modelName={name} busy={busy} {...(context !== kept ? { note: FROM_NEXT } : {})} onPick={pick => onChange(withSlice(options, { ...slice, context: pick }))} />
      {account !== undefined && (
        <SetupSaid
          icon={<UserRound aria-hidden />}
          label="Account"
          value={<Facts oneLine facts={[{ fact: account, className: 'not-last:shrink' }, percent !== undefined && { fact: percent, className: 'shrink-0 text-muted-foreground' }]} />}
          tip="The account of the coding agent's the session runs on; a usage limit moves it on to the next one with room"
        />
      )}
    </>
  )
}

/**
 * How much conversation a session holds (Dani's ask, 2026-12-03; #2598): its cap, a press whose menu
 * holds the caps under the model's window, at which its agent compacts the conversation (less usage,
 * better answers, faster); or the model's full window. What is lit is what the session gets: a cap
 * at or above the window is its full window, the pick kept. A cap the menu does not list (a run's
 * `--context`, a profile's) is read on the press, lit, and ticked in none. A model under the
 * smallest cap has none to offer: the press is greyed out, its hover saying why.
 */
function ContextRow({ pick, window, modelName, busy, note, onPick }: { pick: ContextPick; window: number | undefined; modelName: string | undefined; busy: boolean; note?: string | undefined; onPick: (pick: ContextPick) => void }) {
  const caps = capsUnder(window)
  const full = holdsFullWindow(pick, window)
  const cap = full ? DEFAULT_CONTEXT_CAP : (pick as number)
  const none = caps.length === 0 && window !== undefined ? `${modelName ?? 'The model'} holds ${capWords(window)}: no cap under it to compact at` : undefined
  const press = (
    <DropdownMenuTrigger
      type="button"
      disabled={busy || none !== undefined}
      aria-label={`Context cap: ${capWords(cap)}`}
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
        options={[{ value: 'full', label: FULL_WINDOW, description: `${fullWindowWords(window)}, before its agent compacts the conversation` }]}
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

/**
 * The launcher's rows (his pick A, 2026-11-27): the coding agent, its models and the picked model's
 * levels, each a row of segments, one press each; how much conversation the session holds; then
 * the agent's accounts, the one its runs take first, where it has more than none.
 */
function AgentRows({ agents, current, model, effort, context, window, modelName, busy, onAgent, onModel, onContext }: { agents: MenuAgent[]; current: MenuAgent | undefined; model: string | undefined; effort: EffortChoice; context: ContextPick | undefined; /** How much the model in force holds, where its agent said. */ window: number | undefined; modelName: string | undefined; busy: boolean; onAgent: (driver: string) => void; onModel: (model: string) => void; onContext: (context: ContextPick) => void }) {
  const level = effort.level
  return (
    <>
      <SetupRow icon={<Bot aria-hidden />} label="Coding agent">
        <Segmented size="sm" label="Coding agent" value={current?.value ?? null} disabled={busy} options={agents.map(agent => ({
            value: agent.value,
            label: agent.label,
            ...(agent.logo !== undefined ? { icon: <PackageLogo svg={agent.logo} className="size-3.5" /> } : {}),
            ...(agent.missing ? { description: agent.modelsNote, disabled: true } : {}),
          }))} onChange={onAgent} />
      </SetupRow>
      <SetupRow icon={<Sparkles aria-hidden />} label="Model" {...(current?.fewerNote !== undefined ? { note: current.fewerNote } : {})}>
        {current && current.models.length > 0 ? (
          <ModelRow models={current.models} unoffered={current.unoffered} model={model} busy={busy} onModel={onModel} />
        ) : (
          <span className="text-[0.8125rem] text-muted-foreground">{current?.modelsNote}</span>
        )}
      </SetupRow>
      {effort.levels.length > 0 && (
        <SetupRow icon={<Gauge aria-hidden />} label="Effort">
          <Segmented
            size="sm"
            label="Effort"
            value={level !== undefined && effort.levels.includes(level) ? level : null}
            disabled={busy}
            options={effort.levels.map(one => ({ value: one, label: effortLabel(one) }))}
            onChange={effort.onChange}
          />
        </SetupRow>
      )}
      <ContextRow pick={context ?? DEFAULT_CONTEXT_CAP} window={window} modelName={modelName} busy={busy} onPick={onContext} />
      {current?.accounts}
    </>
  )
}

/**
 * The launcher's models (his pick A, 2026-12-01): four or fewer all in view; of more, the newest of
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
        ...(one.unoffered !== undefined ? { description: start !== '' ? `${one.label}: ${one.unoffered}` : one.unoffered, disabled: true } : start !== '' ? { description: one.label } : {}),
      }))}
      onChange={onModel}
      {...(more.length > 0
        ? {
            more: (
              <DropdownMenu>
                <DropdownMenuTrigger type="button" disabled={busy} aria-label={picked ? `More models, ${picked.label} picked` : 'More models'} {...(picked ? { 'data-checked': '' } : {})} className={cn(segmentClass('sm'), 'gap-1', !picked && 'data-[popup-open]:bg-transparent data-[popup-open]:text-foreground')}>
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

/** How long the launcher waits for the accounts before it draws the agent, model and effort without them. */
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

/** In the launcher and in a profile's editor: the menu, and in a profile its accounts. */
function PickAgent({ in: box, projectId, options, onChange, busy, say }: UiComposerControlProps) {
  const host = useModuleHost()
  const offered = useAgentsOffered(host)
  const agents = agentOptions(offered)
  // Who runs it is picked where what runs is, in the launcher: a profile's accounts are its own ticks.
  const { agents: withAccounts, known: accountsKnown } = useMenuAgents(agents, box === 'launcher', busy)
  const { picked, pick } = usePicked(host)
  const switching = useAction()
  const currentOptions = useRef(options)
  currentOptions.current = options
  const defaults = useDefaults(host, projectId)
  const slice = sliceOf(options)
  // The launcher's run names its own agent once one is picked for it; else it runs on its profile's, or on the one picked for every next run.
  const shown = box === 'launcher' && slice.driver === undefined ? (picked ?? {}) : slice
  const agent = offered?.find(one => one.id === shown.driver) ?? offered?.[0]
  // The launcher shows what its run is on; a profile, what it picks itself.
  const on = box === 'launcher' && agent ? inForce(shown, defaults?.[agent.id] ?? { efforts: {} }) : shown
  const levels = modelEfforts(agent, on.model)
  const current = agents.find(one => one.value === agent?.id)
  const level = on.effort !== undefined ? effortLabel(on.effort) : undefined
  // The launcher's line says the model and the account its run takes in one step: once the accounts are read, so the account is not added to a line already drawn.
  // A read of them that fails, or has not answered in a moment, waits no longer: the agent, model and effort are drawn, the account added once it comes.
  const waitedLong = useLater(ACCOUNTS_WAIT_MS, box === 'launcher' && !accountsKnown)
  const ready = box !== 'launcher' || ((slice.driver !== undefined || picked !== undefined) && (accountsKnown || waitedLong))
  const said = ready && agents.length > 0 ? saidOf(current, on.model, levels, level, box === 'launcher' && shown.model === undefined) : undefined
  const name = modelLabel(current, on.model)
  // The account the run takes, on the launcher's line, one too: its ring says how full it is, which matters most where no other takes over at its limit (#2776).
  const menuAgent = withAccounts.find(one => one.value === agent?.id)
  const account = box === 'launcher' ? menuAgent?.account : undefined
  const words = said !== undefined && account !== undefined ? `${said} · Account: ${accountWords(account.name, account.percent)}` : said
  const logo = current?.logo
  const short = useMemo(() => shortOf(name, level, logo, account?.name, account?.share), [name, level, logo, account?.name, account?.share])
  useEffect(() => say(words !== undefined ? { words, ...(box === 'launcher' && short.length > 0 ? { short } : {}) } : undefined), [words, short, say, box])
  const change = (next: Pick<SliceChange, 'driver' | 'model' | 'effort' | 'context'>): void => {
    const was = { driver: shown.driver, model: shown.model, effort: shown.effort, context: shown.context }
    const merged = { ...was, ...next }
    onChange(withSlice(options, { ...slice, ...merged }))
    // The launcher's pick is also every next run's on this computer, as the menu always was.
    if (box === 'launcher') void pick(Object.fromEntries(Object.entries(merged).filter(([, value]) => value !== undefined)))
  }
  const switchAgent = async (driver: string) => {
    const saved = await switching.run(() => pick({ driver, restore: true }), 'Could not switch coding agents.')
    if (saved.ok) {
      const current = currentOptions.current
      onChange(withSlice(current, { ...sliceOf(current), driver, model: saved.value.model, effort: saved.value.effort, context: saved.value.context }))
    }
  }
  if (!ready || agents.length === 0) return null
  if (box === 'launcher')
    return (
      <>
        <AgentRows
          agents={withAccounts}
          current={menuAgent}
          model={on.model}
          // Keep the model in force when explicitly picking its effort.
          effort={{ levels, level: on.effort, onChange: effort => change({ driver: agent?.id, model: on.model, effort }) }}
          context={shown.context}
          window={modelWindow(agent, on.model)}
          modelName={name}
          // Keep the model and effort in force, as a pick of the effort does.
          onContext={context => change({ driver: agent?.id, model: on.model, effort: on.effort, context })}
          busy={busy || switching.busy}
          onAgent={driver => void switchAgent(driver)}
          onModel={model => change({ driver: agent?.id, model, effort: on.effort !== undefined && modelEfforts(agent, model).includes(on.effort) ? on.effort : undefined })}
        />
        {switching.error && <p role="alert" className="text-xs text-danger">{switching.error}</p>}
      </>
    )
  const menu = (
    <AgentMenu
      agents={withAccounts}
      driver={agent?.id}
      model={shown.model}
      // A model is always one agent's own, so the effort goes with the model it was picked for.
      onChange={(driver, model) => change({ driver, model, effort: undefined })}
      effort={{ levels, level: shown.effort, onChange: effort => change({ effort }) }}
      busy={busy}
    />
  )
  // In a profile's editor, rows of its form (his pick A): the agent and its model, then each agent's accounts.
  return (
    <>
      <SetupRow icon={<Bot aria-hidden />} label="Coding agent">
        {menu}
      </SetupRow>
      {agents.map(one =>
        one.list === 'claude' || one.list === 'codex' ? (
          <ProfileAccounts key={one.value} label={one.label} list={one.list} picked={slice[one.list] ?? []} busy={busy} onChange={accounts => onChange(withSlice(options, { ...slice, [one.list!]: accounts }))} />
        ) : null,
      )}
    </>
  )
}

/** A profile's accounts of one agent's list, as the profile's editor picks them. */
function ProfileAccounts({ label, list, picked, busy, onChange }: { label: string; list: string; picked: readonly string[]; busy: boolean; onChange: (accounts: string[]) => void }) {
  const { view } = useAccounts(useModuleHost(), list)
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
 * A coding agent's accounts to pick from, a line of the profile's form whose list ticks them:
 * "Every account, also new ones", ticked while none is picked, is every one of this computer's,
 * also one added later; one or more ticked, those alone, where the computer has them. This
 * computer's own login, logged out, is offered only while it is picked, and says so.
 */
export function AccountPicks({ label, accounts: all, picked, busy, onTick, onAll }: { label: string; accounts: readonly AccountRow[]; picked: Set<string>; busy: boolean; onTick: (id: string, on: boolean) => void; onAll: () => void }) {
  const accounts = all.filter(account => !account.loggedOut || picked.has(account.id))
  if (accounts.length === 0) return null
  const nameOf = (account: AccountRow) => (account.loggedOut ? `${account.name}, not logged in` : account.name)
  const value = picked.size === 0 ? 'Every account' : accounts.filter(account => picked.has(account.id)).map(nameOf).join(', ') || [...picked].join(', ')
  return (
    <SetupLine icon={<Users aria-hidden />} label={`${label} accounts`} value={value} disabled={busy} className="w-72">
      <DropdownMenuGroup>
        <DropdownMenuLabel className="font-normal">{picked.size === 0 ? `All of this computer's ${label} accounts, the next free one taking over at a limit.` : 'Only these, where the computer the run goes to has them.'}</DropdownMenuLabel>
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
