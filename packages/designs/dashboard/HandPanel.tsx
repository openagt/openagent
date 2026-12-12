import { useEffect, useState, type ReactNode } from 'react'
import { Button, Input, Segmented, Textarea, cn } from '@openagt/ui/module'
import type { Hand } from '../src/bridge.js'
import { cssLines, cssOf, declarationsOf, hexOf, withProperty } from './lib/css.js'

// The panel of an element picked on a board, for changing it by hand, as claude.ai's canvas has
// it: Properties, how its words and its box look, each shown as the board draws it now and set on
// the element itself; and Code, the element's own CSS (its `style`), to read and to write. Every
// change shows on the board at once, and is written into the board's file.

type Tab = 'properties' | 'code'

/** A property the panel shows: its name in CSS, what the panel calls it, and how it is set. */
interface Field {
  property: string
  label: string
  kind: 'colour' | 'text' | 'pick'
  picks?: readonly { value: string; label: string; description?: string }[]
}

const WORDS: readonly Field[] = [
  { property: 'color', label: 'Colour', kind: 'colour' },
  { property: 'font-size', label: 'Size', kind: 'text' },
  {
    property: 'font-weight',
    label: 'Weight',
    kind: 'pick',
    picks: [
      { value: '400', label: '400', description: 'Regular' },
      { value: '500', label: '500', description: 'Medium' },
      { value: '600', label: '600', description: 'Semibold' },
      { value: '700', label: '700', description: 'Bold' },
    ],
  },
  {
    property: 'text-align',
    label: 'Align',
    kind: 'pick',
    picks: [
      { value: 'left', label: 'Left' },
      { value: 'center', label: 'Centre' },
      { value: 'right', label: 'Right' },
    ],
  },
]

const BOX: readonly Field[] = [
  { property: 'background-color', label: 'Fill', kind: 'colour' },
  { property: 'padding', label: 'Padding', kind: 'text' },
  { property: 'margin', label: 'Margin', kind: 'text' },
  { property: 'border-radius', label: 'Radius', kind: 'text' },
  { property: 'opacity', label: 'Opacity', kind: 'text' },
]

/** How the board says where words start, as the panel's picks have it. */
const picked = (field: Field, value: string): string => (field.property === 'text-align' && value === 'start' ? 'left' : field.property === 'text-align' && value === 'end' ? 'right' : value)

/** A value typed, set when the person is done with it: Enter, or leaving the field. It shows what the board draws: again after each change (`drawn`), so a value the board did not take does not stay. */
function Typed({ label, value, drawn, onSet, className }: { label: string; value: string; drawn: unknown; onSet: (value: string) => void; className?: string }) {
  const [text, setText] = useState(value)
  useEffect(() => setText(value), [value, drawn])
  const set = () => text.trim() !== value.trim() && onSet(text)
  return (
    <Input
      aria-label={label}
      value={text}
      spellCheck={false}
      onChange={event => setText(event.target.value)}
      onBlur={set}
      onKeyDown={event => {
        event.stopPropagation()
        if (event.key === 'Enter') set()
        if (event.key === 'Escape') setText(value)
      }}
      className={cn('h-7 px-2 font-mono text-xs', className)}
    />
  )
}

function Row({ field, hand, onSet }: { field: Field; hand: Hand; onSet: (property: string, value: string) => void }) {
  const value = hand.looks[field.property] ?? ''
  const set = (to: string) => onSet(field.property, to)
  let control: ReactNode
  if (field.kind === 'colour') {
    const hex = hexOf(value)
    control = (
      <span className="flex min-w-0 flex-1 items-center gap-1.5">
        <input type="color" aria-label={`${field.label}, by its well`} value={hex ?? '#000000'} onChange={event => set(event.target.value)} className="size-7 shrink-0 cursor-pointer rounded-md border border-input bg-transparent p-0.5" />
        <Typed label={field.label} value={hex ?? value} drawn={hand} onSet={set} />
      </span>
    )
  } else if (field.kind === 'pick') {
    control = <Segmented label={field.label} size="sm" value={field.picks!.some(each => each.value === picked(field, value)) ? picked(field, value) : null} onChange={set} options={field.picks!} className="flex-nowrap" />
  } else control = <Typed label={field.label} value={value} drawn={hand} onSet={set} />
  return (
    <div className="flex items-center gap-2">
      <span className="w-14 shrink-0 text-xs text-muted-foreground">{field.label}</span>
      {control}
    </div>
  )
}

/** How wide the panel is, in pixels: what the canvas keeps clear of the element picked. */
export const HAND_PANEL_WIDTH = 288

export function HandPanel({
  what,
  hand,
  side = 'right',
  onStyle,
  className,
}: {
  /** The element, in words: `h1 · Your orders`. */
  what: string
  hand: Hand
  /** The side of the canvas it stands at: the right, or the left when the element was pressed where the right one stands. */
  side?: 'left' | 'right'
  /** Set the element's own CSS, whole. */
  onStyle: (css: string) => void
  className?: string
}) {
  const [tab, setTab] = useState<Tab>('properties')
  // The Code tab's text: the element's own CSS, until the person types in it.
  const [code, setCode] = useState(() => cssLines(hand.css))
  useEffect(() => setCode(cssLines(hand.css)), [hand.css, hand.path.join('.')])
  const apply = () => onStyle(cssOf(declarationsOf(code)))
  const changed = cssOf(declarationsOf(code)) !== cssOf(declarationsOf(hand.css))
  const set = (property: string, value: string) => onStyle(withProperty(hand.css, property, value))
  return (
    <aside
      data-canvas-tools
      data-side={side}
      aria-label={`${what}: its look`}
      onPointerDown={event => event.stopPropagation()}
      style={{ width: HAND_PANEL_WIDTH }}
      className={cn('absolute top-3 z-20 flex max-h-[calc(100%-6rem)] max-w-[calc(100%-1.5rem)] cursor-default flex-col rounded-lg bg-card text-sm shadow-md ring-1 ring-hairline', side === 'left' ? 'left-3' : 'right-3', className)}
    >
      <div className="flex shrink-0 flex-col gap-2 border-b border-border p-2">
        <p className="truncate px-1 text-xs font-medium" title={what}>
          {what}
        </p>
        <Segmented
          label="What the panel shows"
          size="sm"
          value={tab}
          onChange={setTab}
          options={[
            { value: 'properties', label: 'Properties' },
            { value: 'code', label: 'Code' },
          ]}
          className="flex-nowrap self-start"
        />
      </div>
      {tab === 'properties' ? (
        <div className="flex min-h-0 flex-col gap-3 overflow-y-auto p-3">
          <section aria-label="Words" className="flex flex-col gap-2">
            <h3 className="text-xs font-semibold">Words</h3>
            {WORDS.map(field => (
              <Row key={field.property} field={field} hand={hand} onSet={set} />
            ))}
          </section>
          <section aria-label="Box" className="flex flex-col gap-2">
            <h3 className="text-xs font-semibold">Box</h3>
            {BOX.map(field => (
              <Row key={field.property} field={field} hand={hand} onSet={set} />
            ))}
          </section>
          {hand.words && <p className="text-xs text-muted-foreground">Double-click its words to type over them.</p>}
        </div>
      ) : (
        <div className="flex min-h-0 flex-col gap-2 p-3">
          <p className="text-xs text-muted-foreground">
            This element’s own CSS: the <code className="font-mono">style</code> of its <code className="font-mono">{`<${hand.tag}>`}</code>.
          </p>
          <Textarea
            aria-label="The element's CSS"
            value={code}
            spellCheck={false}
            rows={8}
            placeholder="color: #16a34a;"
            onChange={event => setCode(event.target.value)}
            onKeyDown={event => {
              event.stopPropagation()
              if (event.key === 'Enter' && (event.metaKey || event.ctrlKey)) apply()
            }}
            className="resize-none font-mono text-xs"
          />
          <Button size="sm" disabled={!changed} onClick={apply} className="self-end">
            Apply
          </Button>
        </div>
      )}
    </aside>
  )
}
