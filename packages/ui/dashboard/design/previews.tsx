import { useEffect, useState, type ReactNode } from 'react'
import { Button } from '../components/ui/button.js'
import { Segmented } from '../components/ui/segmented.js'
import { Card, CardContent, CardHeader, CardTitle, PageLink } from '../components/ui/card.js'
import { Input } from '../components/ui/input.js'
import { Badge } from '../components/ui/badge.js'
import { Checkbox } from '../components/ui/checkbox.js'
import { Label } from '../components/ui/label.js'
import { RadioGroup, RadioGroupItem, RadioGroupOption } from '../components/ui/radio-group.js'
import { Select, SelectTrigger, SelectValue } from '../components/ui/select.js'
import { Switch } from '../components/ui/switch.js'
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '../components/ui/table.js'
import { Textarea } from '../components/ui/textarea.js'
import { OptionLabel } from '../components/ui/option-label.js'
import { DisclosureToggle } from '../components/DisclosureToggle.js'
import { Section } from '../components/ui/section.js'
import { List, Row } from '../components/ui/list.js'
import { Facts, Panel, PanelGroup, PanelMore, PanelNote, PanelRow } from '../components/ui/panel.js'
import { PriorityBadge, StateCell, StatePill, type WorkState } from '../components/ui/state.js'
import { Stepper } from '../components/ui/stepper.js'
import { ButtonGroup } from '../components/ui/button-group.js'
import { ComposedField, ComposedFieldFoot, ComposedFieldInput } from '../components/ui/composed-field.js'
import { Empty } from '../components/ui/empty.js'
import { FilterChips } from '../components/FilterChips.js'
import { RowShapes, Slot } from '../components/ui/slot.js'
import { ChevronRight, CornerDownLeft, Ellipsis, Folder, Play, Trash2 } from 'lucide-react'
import { SettingsItem, SettingsItems, SettingsRow, SettingsSection } from '../components/SettingsRows.js'
import { JumpPalette, openJump } from '../components/JumpPalette.js'
import { ShortcutList } from '../components/ShortcutList.js'
import type { AgentMeta } from '../../src/index.js'

// The gallery's card registry (#DESIGN). Every entry renders the REAL component wherever the
// component can stand alone, so a card cannot quietly drift from what ships. The few that cannot
// (portalled tooltips, anything behind an RPC read) are marked `replica` and say so on the
// card, because a silent hand-copy is exactly the drift this gallery exists to catch.

export interface Preview {
  path: string
  group: string
  name: string
  subtitle: string
  width: number
  height?: number
  /** True when the markup is a hand-copy rather than the shipped component. */
  replica?: boolean
  node: ReactNode
}

/** A labelled row inside a card. */
function Labelled({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="flex flex-col gap-2">
      <span className="text-xs font-medium uppercase tracking-wide text-muted-foreground">{label}</span>
      <div className="flex flex-wrap items-center gap-3">{children}</div>
    </div>
  )
}

// ---------------------------------------------------------------- the jump

const at = '2026-11-14T09:00:00Z'
const jumpRun = (id: string, title: string, fields: Partial<AgentMeta> = {}) => ({ projectId: 'shop', projectName: 'shop', agent: { id, title, status: 'done', startedAt: at, updatedAt: at, ...fields } as AgentMeta })

/** The jump as ⌘K opens it, over this card's page: its every-run read has no daemon here, so it lists what the page gave it. */
function Jump() {
  useEffect(openJump, [])
  return (
    <JumpPalette
      waiting={[{ projectId: 'shop', projectName: 'shop', kind: 'waiting', module: 'ask', scope: 'run', run: 'r1', words: 'Needs answer', title: 'Ask which colour the login page should be', mark: 'question' }]}
      runs={[jumpRun('r2', 'Move the cart to a page of its own', { pr: { number: 42, url: '' } }), jumpRun('r3', 'Commit a login page with session cookies'), { ...jumpRun('r4', 'Write the first post'), projectId: 'blog', projectName: 'blog' }]}
      pages={[{ segment: 'tickets', label: 'Tickets' }, { segment: 'agents', label: 'Agents' }]}
      projects={['shop', 'blog', 'shop-admin'].map((name, at) => ({ id: name, path: `/${name}`, addedAt: `2026-0${at + 1}-01T00:00:00.000Z`, name }))}
      scope={null}
      here={{ projectId: null, agentId: null }}
      hrefOf={() => '#'}
      go={() => {}}
    />
  )
}

// ---------------------------------------------------------------- foundations

const TOKENS = [
  ['--background', 'Page canvas'],
  ['--foreground', 'Body text'],
  ['--card', 'Raised surface'],
  ['--card-foreground', 'Text on card'],
  ['--muted', 'Recessed fill'],
  ['--muted-foreground', 'Secondary text'],
  ['--border', 'Hairlines'],
  ['--primary', 'Brand / action'],
  ['--primary-foreground', 'Text on primary'],
  ['--accent', 'Hover fill'],
  ['--accent-foreground', 'Text on accent'],
  ['--success', 'Done, passing'],
  ['--warning', 'Stopped, dirty'],
  ['--danger', 'Failed, destructive'],
  ['--info', 'Unpushed, neutral note'],
] as const

function ColorTokens() {
  return (
    <div className="grid grid-cols-2 gap-3 sm:grid-cols-3">
      {TOKENS.map(([token, use]) => (
        <div key={token} className="flex items-center gap-3">
          <div
            className="h-10 w-10 shrink-0 rounded-md border border-border"
            style={{ background: `var(${token})` }}
          />
          <div className="min-w-0">
            <div className="truncate font-mono text-xs">{token}</div>
            <div className="truncate text-xs text-muted-foreground">{use}</div>
          </div>
        </div>
      ))}
    </div>
  )
}

// The status vocabulary, now tokenised. Each is tuned per theme against that theme's canvas
// rather than picked once from the middle of a palette ramp.
const STATUS = [
  ['Done / passing', 'bg-success', '--success'],
  ['Failed / destructive', 'bg-danger', '--danger'],
  ['Stopped / warning', 'bg-warning', '--warning'],
  ['Working / informational', 'bg-info', '--info'],
  ['Running / live', 'bg-primary', '--primary'],
] as const

function StatusPalette() {
  return (
    <div className="space-y-4">
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-3">
        {STATUS.map(([label, fill, value]) => (
          <div key={label} className="flex items-center gap-2">
            <span className={`h-8 w-8 shrink-0 rounded-md ${fill}`} />
            <div className="min-w-0">
              <div className="truncate text-xs font-medium">{label}</div>
              <div className="truncate font-mono text-xs text-muted-foreground">{value}</div>
            </div>
          </div>
        ))}
      </div>
      <p className="text-xs text-muted-foreground">
        One token per meaning. Before these existed &quot;good&quot; was six different greens and
        <code> amber-500</code> meant both &quot;stopped&quot; and &quot;building, fine&quot;.
      </p>
    </div>
  )
}

// The theme's closed scale (module/theme.css): these steps and no others.
const TYPE = [
  ['text-xl font-semibold', 'Title', '20 / 28, 600: a page, a dialog'],
  ['text-base font-semibold', 'Heading', '16 / 24, 600: a section, a card'],
  ['text-base', 'Prose', '16 / 24, 400: the chat, a ticket, a document'],
  ['text-sm font-medium', 'Body, a label', '14 / 20, 500: a control’s label'],
  ['text-sm', 'Body', '14 / 20, 400: a row’s title, what is read'],
  ['text-xs text-muted-foreground', 'Meta 12:04 · 3 runs', '12 / 16, tabular figures'],
  ['text-2xl font-semibold', 'Website', '24 / 32 and 30 / 36'],
] as const

const TEXT_COLOURS = [
  ['text-foreground', 'Foreground: what is read'],
  ['text-muted-foreground', 'Muted: what explains it'],
  ['text-faint-foreground', 'Faint: a placeholder, what is disabled'],
] as const

function TypeScale() {
  return (
    <div className="space-y-4">
      <div className="space-y-3">
        {TYPE.map(([cls, label, spec]) => (
          <div key={label} className="flex items-baseline justify-between gap-4 border-b border-hairline pb-2 last:border-0">
            <span className={cls}>{label}</span>
            <span className="shrink-0 font-mono text-xs text-muted-foreground">{spec}</span>
          </div>
        ))}
      </div>
      <div className="flex flex-wrap gap-6 text-sm">
        {TEXT_COLOURS.map(([cls, label]) => (
          <span key={cls} className={cls}>
            {label}
          </span>
        ))}
      </div>
    </div>
  )
}

function RadiusScale() {
  const radii = [
    ['rounded-sm', '4: inside a control'],
    ['rounded-md', '6: a control, a menu item'],
    ['rounded-lg', '8: a surface'],
    ['rounded-full', 'A dot, an avatar, a count'],
  ] as const
  return (
    <div className="flex flex-wrap gap-6">
      {radii.map(([cls, use]) => (
        <div key={cls} className="flex flex-col items-center gap-1.5">
          <div className={`h-12 w-12 border border-hairline bg-muted ${cls}`} />
          <span className="font-mono text-xs">{cls}</span>
          <span className="text-xs text-muted-foreground">{use}</span>
        </div>
      ))}
    </div>
  )
}

/** The page, a raised surface, the line and where the keyboard is. */
function Depth() {
  return (
    <div className="flex flex-wrap items-start gap-8 bg-background p-6">
      <div className="flex h-24 w-40 items-center justify-center rounded-lg border border-hairline bg-card text-sm">A card</div>
      <div className="flex h-24 w-40 items-center justify-center rounded-lg border border-hairline bg-card text-sm shadow-lg">Raised</div>
      <button type="button" className="focus-ring h-8 rounded-md bg-accent px-3 text-sm font-medium" autoFocus>
        Focused
      </button>
    </div>
  )
}

// ---------------------------------------------------------------- components

function Buttons() {
  return (
    <div className="space-y-5">
      <Labelled label="Variants">
        <Button>Start agent</Button>
        <Button variant="outline">Outline</Button>
        <Button variant="ghost">Ghost</Button>
      </Labelled>
      <Labelled label="Sizes">
        <Button size="default">Default</Button>
        <Button>Small</Button>
        <Button size="sm">Extra small</Button>
        <Button size="icon" aria-label="Icon">
          <span className="text-xs">IC</span>
        </Button>
        <Button size="icon-sm" aria-label="Icon small">
          <span className="text-xs">S</span>
        </Button>
      </Labelled>
      <Labelled label="States">
        <Button disabled>Disabled</Button>
        <Button variant="outline" disabled>
          Disabled outline
        </Button>
      </Labelled>
      <p className="text-xs text-muted-foreground">
        There is no destructive variant, so every irreversible action in the app (remove worktree,
        delete profile, stop a run) is styled ad hoc at the call site.
      </p>
    </div>
  )
}

function Badges() {
  return (
    <div className="space-y-5">
      <Labelled label="A count, a topic">
        <Badge>3</Badge>
        <Badge>12</Badge>
        <Badge>dashboard</Badge>
        <Badge>Effort: 2</Badge>
      </Labelled>
      <Labelled label="A status word">
        <Badge tone="success">Done</Badge>
        <Badge tone="danger">Failed</Badge>
        <Badge tone="warning">Stopped</Badge>
        <Badge tone="info">Not pushed</Badge>
        <Badge tone="primary">Running</Badge>
        <Badge tone="neutral">Queued</Badge>
      </Labelled>
      <p className="text-xs text-muted-foreground">
        Each in one size: a count or a topic is a pill on a soft fill; a status word is its colour in a dot and the text&apos;s colour in the word, so it reads at 4.5:1 on every surface.
      </p>
    </div>
  )
}

function Cards() {
  return (
    <div className="grid gap-4 sm:grid-cols-2">
      <Card>
        <CardHeader>
          <CardTitle>Agent activity</CardTitle>
        </CardHeader>
        <CardContent>
          <p className="text-sm text-muted-foreground">Header plus content, the dashboard default.</p>
        </CardContent>
      </Card>
      <Card>
        <CardContent className="flex flex-col gap-1">
          <div className="flex items-center gap-1.5 text-xs font-medium uppercase tracking-wide text-muted-foreground">
            Active agents
          </div>
          <div className="text-2xl font-semibold tabular-nums text-primary">3</div>
        </CardContent>
      </Card>
    </div>
  )
}

function StatTiles() {
  const tiles = [
    ['Projects', 12, false],
    ['Active agents', 3, true],
    ['Queue entries', 47, false],
    ['Total agents', 218, false],
  ] as const
  return (
    <div className="grid grid-cols-2 gap-4 lg:grid-cols-4">
      {tiles.map(([label, value, accent]) => (
        <Card key={label}>
          <CardContent className="flex flex-col gap-1">
            <div className="flex items-center gap-1.5 text-xs font-medium uppercase tracking-wide text-muted-foreground">
              {label}
            </div>
            <div className={`text-2xl font-semibold tabular-nums${accent ? ' text-primary' : ''}`}>{value}</div>
          </CardContent>
        </Card>
      ))}
    </div>
  )
}

const UNITS = [
  { value: 'h', label: 'hours' },
  { value: 'd', label: 'days' },
]

/** The fields a form is made of. Every one is the shipped component; the select's list is portalled at runtime, so only its trigger shows here. */
function FormControls() {
  const [colours, setColours] = useState('openagent')
  return (
    <div className="space-y-5">
      <Labelled label="Focus: a field's ring is its edge; a press's ring stands 2px off it">
        <Input aria-label="A focused field" defaultValue="A field" className="w-48 outline-2 -outline-offset-1 outline-focus" />
        <Button variant="secondary" className="outline-2 outline-offset-2 outline-focus">A press</Button>
        <Checkbox aria-label="A focused checkbox" className="outline-2 outline-offset-2 outline-focus" />
      </Labelled>
      <p className="text-xs text-muted-foreground">
        Every field, select and mark has the one edge, <code>--input</code>, at 3:1 or more on each surface it sits on (the page, a card, the sidebar, a hovered row): OpenAgent light 3.08–3.65:1, dark 3.18–3.94:1; Neutral light 3.52–3.84:1, dark 3.32–4.34:1. Under the pointer it goes a step further; ticked or on, it is the primary colour.
      </p>
      <Labelled label="Radio group: one pick among a few that stay in view">
        <RadioGroup aria-label="Wait after a start" defaultValue="skill">
          <RadioGroupOption value="skill">
            As the skill says <span className="text-xs text-muted-foreground">(6 hours)</span>
          </RadioGroupOption>
          <div className="flex items-center gap-2">
            <RadioGroupItem value="every" aria-label="A wait you set" />
            <Input type="number" defaultValue={6} aria-label="How long" className="h-8 w-20 px-2" />
            <span className="text-sm">hours</span>
          </div>
          <RadioGroupOption value="work">No wait</RadioGroupOption>
        </RadioGroup>
      </Labelled>
      <Labelled label="Radio group, disabled">
        <RadioGroup aria-label="Disabled" defaultValue="a" disabled>
          <RadioGroupOption value="a">Picked</RadioGroupOption>
          <RadioGroupOption value="b">Not picked</RadioGroupOption>
        </RadioGroup>
      </Labelled>
      <Labelled label="Select: one pick from a list that opens (trigger shown; the list is a menu popup)">
        <Select items={UNITS} defaultValue="h">
          <SelectTrigger aria-label="Unit" className="w-36">
            <SelectValue />
          </SelectTrigger>
        </Select>
        <Select items={UNITS} defaultValue="d">
          <SelectTrigger aria-label="Unit, small" className="w-28">
            <SelectValue />
          </SelectTrigger>
        </Select>
        <Select items={UNITS} defaultValue="h" disabled>
          <SelectTrigger aria-label="Unit, disabled" className="w-28">
            <SelectValue />
          </SelectTrigger>
        </Select>
      </Labelled>
      <Labelled label="Segmented: one pick among two or three short words, the picked one a card on the track">
        <Segmented label="Colours" value={colours} options={[{ value: 'openagent', label: 'OpenAgent' }, { value: 'neutral', label: 'Neutral' }]} onChange={setColours} />
      </Labelled>
      <Labelled label="Switch: on or off, at once. Checkbox: one line of a form or a list">
        <Switch aria-label="On" defaultChecked />
        <Switch aria-label="Off" />
        <Switch aria-label="Disabled" disabled />
        <Checkbox aria-label="Ticked" defaultChecked />
        <Checkbox aria-label="Not ticked" />
        <Checkbox aria-label="Disabled" disabled />
      </Labelled>
      <Labelled label="Label, input, textarea">
        <div className="w-full max-w-md space-y-2">
          <Label htmlFor="ds-name">
            A name <span className="text-xs text-muted-foreground">optional</span>
          </Label>
          <Input id="ds-name" placeholder="answer-comments" />
          <Label htmlFor="ds-prompt">What the agent is told</Label>
          <Textarea id="ds-prompt" rows={3} placeholder="Answer each new comment below." />
          <Input disabled placeholder="Disabled" />
        </div>
      </Labelled>
    </div>
  )
}

/** A list with columns, and a card whose title opens the card's page. */
function Tables() {
  return (
    <div className="space-y-5">
      <Table>
        <TableHeader>
          <TableRow>
            <TableHead>Status</TableHead>
            <TableHead>Asked</TableHead>
            <TableHead className="text-right">Cost</TableHead>
            <TableHead>Started</TableHead>
          </TableRow>
        </TableHeader>
        <TableBody>
          <TableRow>
            <TableCell className="text-success">done</TableCell>
            <TableCell>/plan-tickets</TableCell>
            <TableCell className="text-right tabular-nums">$0.15</TableCell>
            <TableCell className="text-muted-foreground">4h ago</TableCell>
          </TableRow>
          <TableRow>
            <TableCell className="text-danger">failed</TableCell>
            <TableCell>/triage quick</TableCell>
            <TableCell className="text-right tabular-nums">$0.15</TableCell>
            <TableCell className="text-muted-foreground">1d ago</TableCell>
          </TableRow>
        </TableBody>
      </Table>
      <Section title="A part of the Overview" count={3} action={<PageLink href="/queue" onOpen={() => {}}>Queue</PageLink>} className="max-w-sm">
        <p className="text-sm text-muted-foreground">A summary; the whole is on the page its link opens.</p>
        <Section title="A group of it" count={1} className="mt-4">
          <p className="text-sm text-muted-foreground">A section inside a section, or in a dialog: 14 / 600. A label of a field or a column is the third and last level, 12 / 500 in muted.</p>
        </Section>
      </Section>
    </div>
  )
}

function Disclosures() {
  return (
    <div className="space-y-3">
      <DisclosureToggle open={false} onToggle={() => {}}>
        See actual prompt sent
      </DisclosureToggle>
      <DisclosureToggle open onToggle={() => {}}>
        Context (open)
      </DisclosureToggle>
      <div className="pt-2">
        <OptionLabel label="Worktree" description="Run each session in its own git worktree" />
      </div>
    </div>
  )
}

// Tooltip and dropdown popups are portalled, so they render to nothing server-side. These use the
// popup's exact class string from ui/tooltip.tsx — a replica, flagged as one on the card.
function Overlays() {
  return (
    <div className="flex flex-wrap items-start gap-6">
      <div className="rounded-md border border-border bg-card px-2 py-1 text-xs text-card-foreground shadow-md">
        Copy branch name
      </div>
      <div className="min-w-48 rounded-md border border-border bg-card p-1 text-card-foreground shadow-md">
        <div className="rounded-sm px-2 py-1.5 text-sm">
          <OptionLabel label="Autopilot" description="Accept safe edits without asking" />
        </div>
        <div className="rounded-sm bg-accent px-2 py-1.5 text-sm text-accent-foreground">
          <OptionLabel label="Eco" description="Prefer the cheaper model" />
        </div>
      </div>
    </div>
  )
}

// ---------------------------------------------------------------- data display

const RUNS = ['Add a login page', 'Fix the flaky upload test']

function Slots() {
  const runs = (names: string[]) => (
    <List aria-label="Runs">
      {names.map(name => (
        <Row key={name} leading={<Folder className="size-4" aria-hidden />} title={name} meta="4h ago" />
      ))}
    </List>
  )
  return (
    <div className="space-y-8">
      <Section title="Waiting">
        <Slot of={{ state: 'unknown', value: [] }} shape={<RowShapes />}>
          {runs}
        </Slot>
      </Section>
      <Section title="Answered" count="2">
        <Slot of={{ state: 'fresh', value: RUNS }} shape={<RowShapes />}>
          {runs}
        </Slot>
      </Section>
      <Section title="Asked again, and failed" count="2">
        <Slot of={{ state: 'fresh', value: RUNS, failing: true }} shape={<RowShapes />}>
          {runs}
        </Slot>
      </Section>
    </div>
  )
}

function EmptyStates() {
  return (
    <div className="grid gap-4 sm:grid-cols-2">
      <Card>
        <CardContent>
          <p className="text-sm text-muted-foreground">No finished agents yet.</p>
        </CardContent>
      </Card>
      <Card>
        <CardContent className="flex flex-col items-start gap-3">
          <p className="text-sm text-muted-foreground">Nothing on the agent queue.</p>
          <Button variant="outline">
            Add an entry
          </Button>
        </CardContent>
      </Card>
      <p className="text-xs text-muted-foreground sm:col-span-2">
        Empty states are bare sentences today: no icon, no explanation of what would fill the space,
        and only sometimes a next action.
      </p>
    </div>
  )
}

// ---------------------------------------------------------------- the look's parts

const STATES: WorkState[] = ['working', 'waiting', 'unlanded', 'queued', 'done', 'landed', 'failed', 'stopped', 'idle']

function States() {
  return (
    <div className="space-y-4">
      <Labelled label="The cell">
        {STATES.map(state => (
          <span key={state} className="inline-flex items-center gap-2 text-sm">
            <StateCell state={state} />
            {state}
          </span>
        ))}
      </Labelled>
      <Labelled label="As a pill">
        <StatePill state="working">Working · 7m</StatePill>
        <StatePill state="waiting">Needs answer</StatePill>
        <StatePill state="unlanded">Needs merge</StatePill>
        <StatePill state="queued">Queued</StatePill>
        <StatePill state="done">Done</StatePill>
        <StatePill state="landed">Done</StatePill>
        <StatePill state="failed">Failed</StatePill>
        <StatePill state="stopped">Stopped</StatePill>
      </Labelled>
      <Labelled label="A priority">
        <PriorityBadge priority={10} />
        <PriorityBadge priority={8} />
        <PriorityBadge priority={5} />
        <PriorityBadge priority={0} />
      </Labelled>
    </div>
  )
}

function Panels() {
  const start = (
    <>
      <Button variant="secondary" size="sm">
        <Play className="size-3.5" aria-hidden />
        Start now
      </Button>
      <Button variant="ghost" size="icon-sm" aria-label="More">
        <Ellipsis className="size-4" aria-hidden />
      </Button>
    </>
  )
  return (
    <div className="space-y-8">
      <PanelGroup title="Urgent" badge={<PriorityBadge priority={8} />} count="3" action={<Button variant="link" size="sm">Queue</Button>}>
        <PanelRow state={<StateCell state="working" />} title="Login page" meta={[<span className="font-medium text-info">Claude is on it · 4m</span>, 'from a ticket']} fact="Open run" />
        <PanelRow state={<StateCell state="queued" />} title="A press: the whole row opens it, its presses after its fact" meta={['Next up', 'typed here']} fact="2nd" actions={start} onClick={() => {}} />
        <PanelRow state={<StateCell state="queued" />} title={LONG_TITLE} meta={['from a ticket', LONG_TITLE]} fact="3rd" actions={start} href="#long" onClick={() => {}} />
        <PanelRow
          state={<StateCell state="done" />}
          title="Columns before the fact, all on the title's line"
          meta={['Done in 11m']}
          columns={
            <>
              <Facts facts={['Claude', 'Opus']} className="w-24" />
              <span className="w-12 text-right">#48</span>
            </>
          }
          fact="3:03 PM"
          actions={
            <Button variant="secondary" size="sm">
              Review
            </Button>
          }
          onClick={() => {}}
        />
      </PanelGroup>
      <PanelGroup title="Waiting on human: a press painted full">
        <PanelRow
          state={<StateCell state="waiting" />}
          title="A row whose press is what the person comes for"
          meta={['Needs answer', 'Where should the cart go?']}
          fact="2m"
          actions={<Button size="sm">Answer</Button>}
          onClick={() => {}}
        />
      </PanelGroup>
      <PanelGroup title="Nothing pressable" count="2">
        <PanelRow state={<StateCell state="done" />} title="Its name only" meta={['what is known of it']} fact="2h" />
        <PanelRow before={<span className="w-6 text-right text-xs font-medium tabular-nums text-muted-foreground">P8</span>} title="A fact before its name, in a column of its own" meta={['what is known of it']} fact="1w" />
        <PanelMore onClick={() => {}}>Show 4 more</PanelMore>
      </PanelGroup>
      <PanelGroup title="Bare: its own panel, a sentence where the rows would be" bare>
        <Panel>
          <PanelNote>Nothing waits here.</PanelNote>
        </Panel>
      </PanelGroup>
    </div>
  )
}

function Filters() {
  const [picked, setPicked] = useState<string | null>('working')
  const chips = [
    { value: 'waiting', label: 'Waiting', count: 2 },
    { value: 'working', label: 'Working', count: 2 },
    { value: 'done', label: 'Done', count: 6 },
    { value: 'failed', label: 'Failed', count: 2 },
  ]
  return <FilterChips chips={chips} total={12} picked={picked} onPick={setPicked} />
}

function Composing() {
  return (
    <div className="max-w-xl space-y-6">
      <ComposedField>
        <ComposedFieldInput aria-label="A task" placeholder="Add a task: what should an agent do?" />
        <ComposedFieldFoot>
          <Select items={[{ value: '5', label: 'Priority 5' }]} value="5">
            <SelectTrigger aria-label="Priority" className="h-7 w-auto border-transparent bg-accent px-2">
              <SelectValue />
            </SelectTrigger>
          </Select>
          <p className="min-w-0 flex-1 text-xs text-faint-foreground">Goes to the end of priority 5</p>
          <span className="inline-flex items-center gap-1 text-xs text-faint-foreground max-md:hidden">
            <kbd className="inline-flex h-4.5 items-center rounded-sm px-1 ring-1 ring-hairline ring-inset">
              <CornerDownLeft className="size-3" aria-hidden />
            </kbd>
            to add
          </span>
          <Button variant="secondary" size="sm">Add</Button>
        </ComposedFieldFoot>
      </ComposedField>
      <Labelled label="A stepper joined to its press">
        <ButtonGroup>
          <Stepper value={2} max={5} unit="agents" label="How many agents" fewer="One fewer" more="One more" onChange={() => {}} />
          <Button>
            <Play className="size-3.5" aria-hidden />
            Start 2
          </Button>
        </ButtonGroup>
      </Labelled>
    </div>
  )
}

function Empties() {
  return (
    <div className="max-w-xl space-y-8">
      <Empty title="No runs yet." action={<Button variant="secondary">New agent session</Button>}>
        A run shows here from the moment an agent starts.
      </Empty>
      <Empty title="Nothing queued." />
    </div>
  )
}

// ---------------------------------------------------------------- registry

const LONG_TITLE = 'Move the release notes for every package into one page the website renders, and link each version from the changelog of its own'

function Lists() {
  const remove = (
    <Button variant="ghost" size="icon-sm" aria-label="Remove">
      <Trash2 className="size-4" aria-hidden />
    </Button>
  )
  return (
    <div className="space-y-8">
      <Section title="Runs" count="4" action={<Button variant="secondary" size="sm">New run</Button>}>
        <List aria-label="Runs">
          <Row leading={<Folder className="size-4" aria-hidden />} title="A link: the whole row opens it, Ctrl+click in a new tab" meta="4h ago" href="#row" onClick={() => {}} actions={remove} />
          <Row leading={<Folder className="size-4" aria-hidden />} title="A press: the whole row does it" meta={<ChevronRight className="size-4" aria-hidden />} onClick={() => {}} />
          <Row title="Neither: only its own action" meta="12 files" actions={remove} />
          <Row leading={<Folder className="size-4" aria-hidden />} title="Two lines: its name" detail="and, under it, what it was asked: the row is 48 high" meta="2d ago" href="#two" onClick={() => {}} actions={remove} />
          <Row leading={<Folder className="size-4" aria-hidden />} title={LONG_TITLE} meta={<Facts facts={['$0.15', '2d ago']} />} href="#long" actions={remove} />
        </List>
      </Section>
      <Section title="Boxed: in something with no edge of its own" count="2">
        <List boxed aria-label="Boxed">
          <Row leading={<Folder className="size-4" aria-hidden />} title="shop" meta={<ChevronRight className="size-4" aria-hidden />} onClick={() => {}} />
          <Row leading={<Folder className="size-4" aria-hidden />} title="blog" meta={<ChevronRight className="size-4" aria-hidden />} onClick={() => {}} />
        </List>
      </Section>
      <Section title="Two lines on a phone" count="2">
        <List aria-label="Stacked on a phone">
          <Row stackOnPhone title={LONG_TITLE} meta={<Facts facts={['shop', 'done', '$0.15', '12:04']} />} href="#stacked" onClick={() => {}} />
          <Row stackOnPhone title="A short one stays one line, 44 high" meta="12:01" href="#short" onClick={() => {}} />
        </List>
      </Section>
      <Section title="Nothing in it" count="0">
        <p className="text-sm text-muted-foreground">No run yet. Start one from the message box.</p>
      </Section>
      <Section title={LONG_TITLE} count="40" action={<Button variant="link" size="sm">All runs</Button>}>
        <p className="text-sm text-muted-foreground">A long heading is cut; its count and its press stay.</p>
      </Section>
    </div>
  )
}

/** An entry of Settings: its rows on the dialog's inset, one just saved, then things listed in it, one lit as under the pointer. */
function SettingsRows() {
  return (
    <div className="max-w-2xl space-y-8 rounded-lg bg-card p-6 ring-1 ring-hairline">
      <SettingsSection>
        <SettingsRow label="Name each run" description="A small model is asked for the two to five words a run's row shows." saved control={<Switch aria-label="Name each run" defaultChecked />} />
        <SettingsRow label="Show what the coding agent thought" description="Inside a run of steps, a row for each thought between them." control={<Switch aria-label="Show what the coding agent thought" />} />
      </SettingsSection>
      <Section title="Folders searched on this computer">
        <SettingsItems aria-label="Folders searched">
          <SettingsItem icon={Folder} title="~/oss" detail={<Facts facts={['12 repositories', 'added 2d ago']} />} actions={<Button variant="ghost" size="icon-sm" className="-mr-1.5" aria-label="~/oss: more"><Ellipsis className="size-4" aria-hidden /></Button>} />
          <SettingsItem icon={Folder} title="~/work" detail={<Facts facts={['3 repositories']} />} end={<><Badge tone="success">Searched</Badge><ChevronRight aria-hidden /></>} onClick={() => {}} />
        </SettingsItems>
      </Section>
    </div>
  )
}

export const PREVIEWS: Preview[] = [
  {
    path: 'foundations/color-tokens.html',
    group: 'Foundations',
    name: 'Color tokens',
    subtitle: '15 semantic tokens, light + dark',
    width: 900,
    node: <ColorTokens />,
  },
  {
    path: 'foundations/status-palette.html',
    group: 'Foundations',
    name: 'Status palette',
    subtitle: 'One token per meaning, tuned per theme',
    width: 900,
    node: <StatusPalette />,
  },
  {
    path: 'foundations/typography.html',
    group: 'Foundations',
    name: 'Type scale',
    subtitle: 'Five roles on six steps, three text colours',
    width: 900,
    node: <TypeScale />,
  },
  {
    path: 'foundations/radius.html',
    group: 'Foundations',
    name: 'Radius scale',
    subtitle: 'Four steps, by role',
    width: 900,
    node: <RadiusScale />,
  },
  {
    path: 'foundations/depth.html',
    group: 'Foundations',
    name: 'Depth, lines and focus',
    subtitle: 'The hairline, the raised shadow, the focus ring',
    width: 900,
    node: <Depth />,
  },
  {
    path: 'components/button.html',
    group: 'Components',
    name: 'Button',
    subtitle: '3 variants, 5 sizes, disabled',
    width: 900,
    node: <Buttons />,
  },
  {
    path: 'components/badge.html',
    group: 'Components',
    name: 'Badge',
    subtitle: 'Event kinds and status pills',
    width: 900,
    node: <Badges />,
  },
  {
    path: 'components/card.html',
    group: 'Components',
    name: 'Card',
    subtitle: 'Header + content, and the bare tile form',
    width: 900,
    node: <Cards />,
  },
  {
    path: 'components/stat-tile.html',
    group: 'Components',
    name: 'Stat tile',
    subtitle: 'The Overview KPI row, accent on active',
    width: 900,
    node: <StatTiles />,
  },
  {
    path: 'components/settings-rows.html',
    group: 'Components',
    name: 'Settings rows',
    subtitle: 'A setting on the dialog\'s inset, its control centred; things listed 24 apart, a fill pulled out by its own padding',
    width: 900,
    node: <SettingsRows />,
  },
  {
    path: 'components/form-controls.html',
    group: 'Components',
    name: 'Form controls',
    subtitle: 'Radio group, segmented, select, switch, checkbox, label, input, textarea',
    width: 900,
    node: <FormControls />,
  },
  {
    path: 'components/table.html',
    group: 'Components',
    name: 'Table + card title link',
    subtitle: 'A list with columns, and a card that opens its page',
    width: 900,
    node: <Tables />,
  },
  {
    path: 'components/list.html',
    group: 'Components',
    name: 'Section + list',
    subtitle: 'A heading with its count and press, then rows on the page or boxed, a link, a press, or holding their own action',
    width: 900,
    node: <Lists />,
  },
  {
    path: 'components/state.html',
    group: 'Components',
    name: 'State marks + priority',
    subtitle: 'The logo\'s hexagon in each state, alone and as a pill; a priority as P8',
    width: 900,
    node: <States />,
  },
  {
    path: 'components/panel.html',
    group: 'Components',
    name: 'Card + panel of rows',
    subtitle: 'A group header (name, badge, count, link) over a card of two-line rows: a state, a name, what is known, one fact that gives way to the row\'s presses',
    width: 900,
    node: <Panels />,
  },
  {
    path: 'components/filter.html',
    group: 'Components',
    name: 'Segmented filter',
    subtitle: 'A list told apart by one field: All and a segment per value, each with its count, the picked one a card on the track',
    width: 900,
    node: <Filters />,
  },
  {
    path: 'components/composed-field.html',
    group: 'Components',
    name: 'Composed field + stepper',
    subtitle: 'The text, a pick and the send in one card; a count joined to the press it counts for',
    width: 900,
    node: <Composing />,
  },
  {
    path: 'components/empty.html',
    group: 'Components',
    name: 'Empty',
    subtitle: 'Nothing here yet, said as the page: one plain sentence on the column\'s edge, what fills it, the press that does',
    width: 900,
    node: <Empties />,
  },
  {
    path: 'components/disclosure.html',
    group: 'Components',
    name: 'Disclosure + option label',
    subtitle: 'Collapsible toggles and menu labels',
    width: 900,
    node: <Disclosures />,
  },
  {
    path: 'components/overlays.html',
    group: 'Components',
    name: 'Tooltip + menu popup',
    subtitle: 'Portalled surfaces (replica)',
    width: 900,
    replica: true,
    node: <Overlays />,
  },
  {
    path: 'components/slot.html',
    group: 'Components',
    name: 'Slot',
    subtitle: 'Where an answer is drawn: its shape while it is read (unseen for 200ms, then pulsing), the answer, a note when asking again failed. A kept answer fades after a second, and a held one dims: neither shows on a still page',
    width: 900,
    node: <Slots />,
  },
  {
    path: 'patterns/jump.html',
    group: 'Patterns',
    name: 'Jump',
    subtitle: '⌘K or Ctrl+K, over the whole window in a blue frame: the projects and the repos, then the recent sessions, what else waits on you and the pages, the short keys on their rows; on a wide one the highlighted row\'s details on the right',
    width: 900,
    height: 560,
    node: <Jump />,
  },
  {
    path: 'patterns/shortcuts.html',
    group: 'Patterns',
    name: 'Keyboard shortcuts',
    subtitle: 'Every key, by where it works: ? and Settings show it',
    width: 600,
    node: <ShortcutList />,
  },
  {
    path: 'patterns/empty-states.html',
    group: 'Patterns',
    name: 'Empty states',
    subtitle: 'What the rails show with no data',
    width: 900,
    node: <EmptyStates />,
  },
]
