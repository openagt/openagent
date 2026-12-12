import { useEffect, useRef, useState, type ReactNode } from 'react'
import { X } from 'lucide-react'
import { Button, DropdownMenu, DropdownMenuContent, DropdownMenuRadioGroup, DropdownMenuRadioItem, DropdownMenuTrigger, Input, MenuTick, Segmented, Textarea, buttonVariants, cn } from '@openagt/ui/module'
import type { Hand } from '../src/bridge.js'
import { ALIGNS, alignOf } from './ElementBar.js'
import { cssLines, cssOf, declarationsOf, hexOf, inTextStyle, TEXT_STYLES, textStyleName, withProperties, withProperty } from './lib/css.js'

// The panel of an element picked on a board, for changing it by hand, as claude.ai's canvas has
// it, opened from the bar over the element: at its top the layers that hold the element, each a
// press that picks it; then Properties, how its words, its size, its layout and its look are, each
// shown as the board draws it now and set on the element itself; and Code, the element's own CSS
// (its `style`), to read and to write. Every change shows on the board at once, and is written into
// the board's file.

type Tab = 'properties' | 'code'

const WEIGHTS = [
  { value: '100', label: 'Thin' },
  { value: '200', label: 'Extra light' },
  { value: '300', label: 'Light' },
  { value: '400', label: 'Regular' },
  { value: '500', label: 'Medium' },
  { value: '600', label: 'Semibold' },
  { value: '700', label: 'Bold' },
  { value: '800', label: 'Extra bold' },
  { value: '900', label: 'Black' },
] as const

const BORDERS = [
  { value: 'none', label: 'None' },
  { value: 'solid', label: 'Solid' },
  { value: 'dashed', label: 'Dashed' },
  { value: 'dotted', label: 'Dotted' },
] as const

/** A value as a person reads it: a font by its first family, a length to a tenth of a pixel. */
export function shown(property: string, value: string): string {
  if (property === 'font-family') return value.split(',')[0]!.trim().replace(/^["']|["']$/g, '')
  return value.replace(/(-?\d+\.\d+)px/g, (_, n: string) => `${Math.round(Number(n) * 10) / 10}px`)
}

/**
 * A value typed, set when the person is done with it: Enter, or leaving the field. It shows what
 * the board draws, again after each change (`drawn`), so a value the board did not take does not
 * stay; but not over what the person is typing.
 */
function Typed({ label, value, drawn, onSet, className }: { label: string; value: string; drawn: unknown; onSet: (value: string) => void; className?: string }) {
  const [text, setText] = useState(value)
  const typing = useRef(false)
  useEffect(() => {
    if (!typing.current) setText(value)
  }, [value, drawn])
  const set = () => {
    typing.current = false
    if (text.trim() !== value.trim()) onSet(text)
  }
  return (
    <Input
      aria-label={label}
      value={text}
      spellCheck={false}
      onChange={event => {
        typing.current = true
        setText(event.target.value)
      }}
      onBlur={set}
      onKeyDown={event => {
        event.stopPropagation()
        if (event.key === 'Enter') set()
        if (event.key === 'Escape') {
          typing.current = false
          setText(value)
        }
      }}
      className={cn('h-7 min-w-0 px-2 font-mono text-xs', className)}
    />
  )
}

/** A colour: its well, and its value typed. */
function Colour({ label, value, drawn, onSet }: { label: string; value: string; drawn: unknown; onSet: (value: string) => void }) {
  const hex = hexOf(value)
  return (
    <span className="flex min-w-0 flex-1 items-center gap-1.5">
      <input type="color" aria-label={`${label}, by its well`} value={hex ?? '#000000'} onChange={event => onSet(event.target.value)} className="size-7 shrink-0 cursor-pointer rounded-md border border-input bg-transparent p-0.5" />
      <Typed label={label} value={hex ?? value} drawn={drawn} onSet={onSet} />
    </span>
  )
}

/** A list to pick one of, its choice shown on it. */
function Pick({ label, value, options, onPick }: { label: string; value: string; options: readonly { value: string; label: string }[]; onPick: (value: string) => void }) {
  return (
    <DropdownMenu>
      <DropdownMenuTrigger aria-label={label} className={cn(buttonVariants({ variant: 'outline', size: 'sm' }), 'h-7 min-w-0 flex-1 justify-between px-2 text-xs font-normal data-[popup-open]:bg-accent')}>
        <span className="truncate">{options.find(each => each.value === value)?.label ?? (value || '—')}</span>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="start" className="min-w-36">
        <DropdownMenuRadioGroup value={value} onValueChange={(to: string) => onPick(to)}>
          {options.map(each => (
            <DropdownMenuRadioItem key={each.value} value={each.value}>
              <span className="flex-1">{each.label}</span>
              <MenuTick on={each.value === value} />
            </DropdownMenuRadioItem>
          ))}
        </DropdownMenuRadioGroup>
      </DropdownMenuContent>
    </DropdownMenu>
  )
}

function Row({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="flex items-center gap-2">
      <span className="w-16 shrink-0 text-xs text-muted-foreground">{label}</span>
      <span className="flex min-w-0 flex-1 items-center gap-1.5">{children}</span>
    </div>
  )
}

function Part({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section aria-label={title} className="flex flex-col gap-2 border-t border-border px-3 py-3 first:border-t-0">
      <h3 className="text-xs font-semibold">{title}</h3>
      {children}
    </section>
  )
}

/** How wide the panel is, in pixels: what the canvas keeps clear of the element picked. */
export const HAND_PANEL_WIDTH = 288

export function HandPanel({
  what,
  hand,
  side = 'right',
  onStyle,
  onLayer,
  onClose,
  className,
}: {
  /** The element, in words: `h1 · Your orders`. */
  what: string
  hand: Hand
  /** The side of the canvas it stands at: the right, or the left when the element was pressed where the right one stands. */
  side?: 'left' | 'right'
  /** Set the element's own CSS, whole. */
  onStyle: (css: string) => void
  /** Pick one of the layers that hold the element, by its path. */
  onLayer: (path: number[]) => void
  onClose: () => void
  className?: string
}) {
  const [tab, setTab] = useState<Tab>('properties')
  // The Code tab's text: the element's own CSS, until the person types in it.
  const [code, setCode] = useState(() => cssLines(hand.css))
  useEffect(() => setCode(cssLines(hand.css)), [hand.css, hand.path.join('.')])
  const apply = () => onStyle(cssOf(declarationsOf(code)))
  const changed = cssOf(declarationsOf(code)) !== cssOf(declarationsOf(hand.css))
  const looks = hand.looks
  const set = (property: string) => (value: string) => onStyle(withProperty(hand.css, property, value))
  const typed = (label: string, property: string) => <Typed label={label} value={shown(property, looks[property] ?? '')} drawn={hand} onSet={set(property)} />
  const textStyle = textStyleName(hand.tag, looks)
  const opacity = Math.round(Number(looks['opacity'] ?? '1') * 100)
  const border = looks['border-top-style'] ?? 'none'
  const setBorder = (style: string) =>
    onStyle(style === 'none' ? withProperty(hand.css, 'border-style', 'none') : withProperties(hand.css, { 'border-style': style, ...(Number.parseFloat(looks['border-top-width'] ?? '0') > 0 ? {} : { 'border-width': '1px' }) }))
  return (
    <aside
      data-canvas-tools
      data-side={side}
      aria-label={`${what}: its look`}
      onPointerDown={event => event.stopPropagation()}
      style={{ width: HAND_PANEL_WIDTH }}
      className={cn('absolute top-3 z-20 flex max-h-[calc(100%-6rem)] max-w-[calc(100%-1.5rem)] cursor-default flex-col rounded-lg bg-card text-sm shadow-md ring-1 ring-hairline', side === 'left' ? 'left-3' : 'right-3', className)}
    >
      <div className="flex shrink-0 items-center gap-2 border-b border-border p-2">
        <Segmented
          label="What the panel shows"
          size="sm"
          value={tab}
          onChange={setTab}
          options={[
            { value: 'properties', label: 'Properties' },
            { value: 'code', label: 'Code' },
          ]}
          className="flex-nowrap"
        />
        <Button variant="ghost" size="icon-sm" aria-label="Close the properties" onClick={onClose} className="ml-auto">
          <X aria-hidden className="size-4" />
        </Button>
      </div>
      <ol aria-label="Layers" className="shrink-0 border-b border-border py-1.5">
        {hand.layers.map((name, at) => {
          const self = at === hand.layers.length - 1
          return (
            <li key={at}>
              <button
                type="button"
                aria-current={self ? 'true' : undefined}
                disabled={self}
                onClick={() => onLayer(hand.path.slice(0, at + 1))}
                className={cn('focus-ring flex w-full min-w-0 items-center py-0.5 pr-3 text-left text-xs', self ? 'font-medium text-foreground' : 'text-muted-foreground hover:bg-accent hover:text-foreground')}
                style={{ paddingLeft: 12 + Math.min(at, 6) * 10 }}
              >
                <span className="truncate">{name || hand.tag}</span>
              </button>
            </li>
          )
        })}
      </ol>
      {tab === 'properties' ? (
        <div className="flex min-h-0 flex-col overflow-y-auto">
          {hand.words && (
            <Part title="Text">
              <Row label="Style">
                <Pick label="Text style" value={textStyle} options={TEXT_STYLES.map(each => ({ value: each.name, label: each.name }))} onPick={name => onStyle(inTextStyle(hand.css, TEXT_STYLES.find(each => each.name === name)!))} />
              </Row>
              <Row label="Font">{typed('Font', 'font-family')}</Row>
              <Row label="Weight">
                <Pick label="Weight" value={looks['font-weight'] ?? ''} options={WEIGHTS} onPick={set('font-weight')} />
              </Row>
              <Row label="Size">{typed('Size', 'font-size')}</Row>
              <Row label="Spacing">
                {typed('Line height', 'line-height')}
                {typed('Letter spacing', 'letter-spacing')}
              </Row>
              <Row label="Colour">
                <Colour label="Colour" value={looks['color'] ?? ''} drawn={hand} onSet={set('color')} />
              </Row>
              <Row label="Align">
                <div role="radiogroup" aria-label="Align" className="flex items-center gap-0.5">
                  {ALIGNS.map(each => (
                    <button
                      key={each.value}
                      type="button"
                      role="radio"
                      aria-checked={alignOf(looks['text-align']) === each.value}
                      aria-label={each.label}
                      title={each.label}
                      onClick={() => set('text-align')(each.value)}
                      className={cn('focus-ring flex size-7 items-center justify-center rounded-md text-muted-foreground hover:bg-accent hover:text-foreground', alignOf(looks['text-align']) === each.value && 'bg-accent text-foreground')}
                    >
                      <each.Icon aria-hidden className="size-3.5" />
                    </button>
                  ))}
                </div>
              </Row>
            </Part>
          )}
          <Part title="Size">
            <Row label="Width">{typed('Width', 'width')}</Row>
            <Row label="Height">{typed('Height', 'height')}</Row>
          </Part>
          <Part title="Layout">
            <Row label="Padding">{typed('Padding', 'padding')}</Row>
            <Row label="Margin">{typed('Margin', 'margin')}</Row>
          </Part>
          <Part title="Appearance">
            <Row label="Fill">
              <Colour label="Fill" value={looks['background-color'] ?? ''} drawn={hand} onSet={set('background-color')} />
            </Row>
            <Row label="Opacity">
              <input type="range" aria-label="Opacity, by its slider" min={0} max={100} value={Number.isFinite(opacity) ? opacity : 100} onChange={event => set('opacity')(String(Number(event.target.value) / 100))} className="min-w-0 flex-1 accent-primary" />
              <Typed label="Opacity" value={looks['opacity'] ?? ''} drawn={hand} onSet={set('opacity')} className="w-14 flex-none" />
            </Row>
            <Row label="Radius">{typed('Radius', 'border-radius')}</Row>
            <Row label="Border">
              <Pick label="Border" value={BORDERS.some(each => each.value === border) ? border : ''} options={BORDERS} onPick={setBorder} />
            </Row>
          </Part>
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
