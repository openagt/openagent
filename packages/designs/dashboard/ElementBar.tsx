import { useState, type CSSProperties, type ReactNode } from 'react'
import { AlignCenter, AlignJustify, AlignLeft, AlignRight, Bold, ChevronDown, Italic, Link2, MessageSquarePlus, SlidersHorizontal, Underline } from 'lucide-react'
import { Button, buttonVariants, cn, DropdownMenu, DropdownMenuContent, DropdownMenuRadioGroup, DropdownMenuRadioItem, DropdownMenuTrigger, Input, MenuTick, Popover, PopoverContent, PopoverTrigger, Tooltip, TooltipContent, TooltipTrigger } from '@openagt/util-ui-elements'
import type { Hand } from '../src/bridge.js'
import { BORDERS, hasBorder, hasFill, hexOf, inTextStyle, TEXT_STYLES, textStyleName, withBorder, withProperty } from './lib/css.js'

// The small bar over an element picked on a board, as a design tool has it. For words: their text
// style and size; bold, italic, underline, colour, align and a link's address. For a box (a card, a
// section, a button: what holds no words of its own, or is filled or edged): its fill, its edge and
// how round its corners are. A box with words has both, short: no align, and a link's address on a
// link alone. Then the bubble, which opens a comment on it, and Properties, which opens the panel
// of all of its look. Each change is set on the element's own CSS, shown on the board at once and
// written into its file. While the panel is open, the bar is the bubble and Properties alone.

const BAR = 'flex items-center gap-0.5 rounded-lg bg-card p-1 shadow-md ring-1 ring-hairline'

/** The sizes of type the bar offers, in pixels. */
const SIZES = [12, 14, 16, 18, 20, 24, 28, 32, 40, 48, 64, 72] as const

/** How round the bar makes a box's corners, in pixels; the last one a pill. */
const RADII = [0, 2, 4, 6, 8, 12, 16, 24, 999] as const
const radiusLabel = (radius: number): string => (radius >= 999 ? 'Full' : String(radius))

export const ALIGNS = [
  { value: 'left', label: 'Left', Icon: AlignLeft },
  { value: 'center', label: 'Centre', Icon: AlignCenter },
  { value: 'right', label: 'Right', Icon: AlignRight },
  { value: 'justify', label: 'Justify', Icon: AlignJustify },
] as const

/** How the board says where words start, as the align picks have it. */
export const alignOf = (value: string | undefined): string => (value === 'start' || value === undefined || value === '' ? 'left' : value === 'end' ? 'right' : value)

/** Whether the board draws an element's words bold: a weight of 600 or more. */
export const isBold = (looks: Readonly<Record<string, string>>): boolean => Number(looks['font-weight']) >= 600

function Press({ label, keyName, on, disabled, onClick, children }: { label: string; keyName?: string; on?: boolean; disabled?: boolean; onClick: () => void; children: ReactNode }) {
  return (
    <Tooltip>
      <TooltipTrigger render={<Button variant="ghost" size="icon-sm" aria-label={label} aria-pressed={on} disabled={disabled} onClick={onClick} className={cn(on && 'bg-accent text-accent-foreground')} />}>{children}</TooltipTrigger>
      <TooltipContent>
        {label}
        {keyName !== undefined && <kbd className="ml-1 font-sans text-muted-foreground">{keyName}</kbd>}
      </TooltipContent>
    </Tooltip>
  )
}

/** A press that opens a list to choose from, its choice shown on it. */
function ListPress({ label, shown, value, options, onPick, className }: { label: string; shown: ReactNode; value: string; options: readonly { value: string; label: ReactNode }[]; onPick: (value: string) => void; className?: string }) {
  return (
    <DropdownMenu>
      <Tooltip>
        <TooltipTrigger render={<DropdownMenuTrigger aria-label={label} className={cn(buttonVariants({ variant: 'ghost', size: 'sm' }), 'gap-1 px-1.5 data-[popup-open]:bg-accent', className)} />}>
          {shown}
          <ChevronDown aria-hidden className="size-3 text-muted-foreground" />
        </TooltipTrigger>
        <TooltipContent>{label}</TooltipContent>
      </Tooltip>
      <DropdownMenuContent side="top" align="start" className="min-w-32">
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

const Divider = () => <span aria-hidden className="mx-0.5 h-5 w-px bg-hairline" />

/** A colour well as a press of the bar: what it colours shown on it, the browser's own picker under it. */
function ColourPress({ label, value, onSet, children }: { label: string; value: string; onSet: (value: string) => void; children: ReactNode }) {
  return (
    <Tooltip>
      <TooltipTrigger render={<label className={cn(buttonVariants({ variant: 'ghost', size: 'icon-sm' }), 'relative cursor-pointer')} />}>
        {children}
        <input type="color" aria-label={label} value={value} onChange={event => onSet(event.target.value)} className="absolute inset-0 cursor-pointer opacity-0" />
      </TooltipTrigger>
      <TooltipContent>{label}</TooltipContent>
    </Tooltip>
  )
}

/** A box's look: its fill, its edge (how it is drawn, and in what colour once it is), how round its corners are. */
function BoxLook({ hand, onStyle }: { hand: Hand; onStyle: (css: string) => void }) {
  const { looks } = hand
  const set = (property: string, value: string) => onStyle(withProperty(hand.css, property, value))
  const fill = hasFill(looks) ? hexOf(looks['background-color'] ?? '') : undefined
  const border = hasBorder(looks) ? (looks['border-top-style'] ?? 'none') : 'none'
  const edge = hexOf(looks['border-top-color'] ?? '') ?? '#000000'
  const radius = Math.round(Number.parseFloat(looks['border-radius'] ?? '0')) || 0
  return (
    <>
      <ColourPress label="Fill" value={fill ?? '#ffffff'} onSet={to => set('background-color', to)}>
        {/* No fill: a square struck through, as a design tool draws "none". */}
        <span aria-hidden className="size-4 rounded-sm ring-1 ring-foreground/30" style={hasFill(looks) ? { backgroundColor: looks['background-color'] } : { backgroundImage: 'linear-gradient(to top right, transparent 46%, var(--destructive) 46%, var(--destructive) 54%, transparent 54%)' }} />
      </ColourPress>
      <ListPress
        label="Border"
        shown={<span aria-hidden className="size-4 rounded-sm border-2 border-foreground/70" style={{ borderStyle: border === 'none' ? 'solid' : border, opacity: border === 'none' ? 0.35 : 1 }} />}
        value={BORDERS.some(each => each.value === border) ? border : ''}
        options={BORDERS}
        onPick={to => onStyle(withBorder(hand.css, looks, to))}
      />
      {border !== 'none' && (
        <ColourPress label="Border colour" value={edge} onSet={to => set('border-color', to)}>
          <span aria-hidden className="size-4 rounded-full border-[3px]" style={{ borderColor: edge }} />
        </ColourPress>
      )}
      <ListPress
        label="Corner radius"
        shown={
          <>
            <svg aria-hidden viewBox="0 0 16 16" className="size-4 fill-none stroke-current" strokeWidth="1.5" strokeLinecap="round">
              <path d="M3 13V8a5 5 0 0 1 5-5h5" />
            </svg>
            <span className="min-w-3 text-left text-xs tabular-nums">{radiusLabel(radius)}</span>
          </>
        }
        value={String(Math.min(radius, 999))}
        options={[...new Set([...RADII, Math.min(radius, 999)])].sort((a, b) => a - b).map(each => ({ value: String(each), label: <span className="tabular-nums">{radiusLabel(each)}</span> }))}
        onPick={to => set('border-radius', `${to}px`)}
      />
    </>
  )
}

/** A link's address, set from a small box. */
function LinkPress({ hand, onLink }: { hand: Hand; onLink: (href: string) => void }) {
  const [open, setOpen] = useState(false)
  const [href, setHref] = useState(hand.href ?? '')
  const isLink = hand.tag === 'a'
  if (!isLink)
    return (
      <Tooltip>
        <TooltipTrigger render={<span tabIndex={0} className="inline-flex" />}>
          <Button variant="ghost" size="icon-sm" aria-label="Link" disabled>
            <Link2 aria-hidden className="size-4" />
          </Button>
        </TooltipTrigger>
        <TooltipContent>Link: pick a link to change its address</TooltipContent>
      </Tooltip>
    )
  const save = () => {
    if (href.trim() !== (hand.href ?? '')) onLink(href.trim())
    setOpen(false)
  }
  return (
    <Popover
      open={open}
      onOpenChange={(next: boolean) => {
        setOpen(next)
        if (next) setHref(hand.href ?? '')
      }}
    >
      <Tooltip>
        <TooltipTrigger render={<PopoverTrigger aria-label="Link" className={cn(buttonVariants({ variant: 'ghost', size: 'icon-sm' }))} />}>
          <Link2 aria-hidden className="size-4" />
        </TooltipTrigger>
        <TooltipContent>Link: its address</TooltipContent>
      </Tooltip>
      <PopoverContent className="w-64">
        <Input
          autoFocus
          aria-label="The link's address"
          value={href}
          placeholder="https://… or #part"
          spellCheck={false}
          onChange={event => setHref(event.target.value)}
          onKeyDown={event => {
            event.stopPropagation()
            if (event.key === 'Enter') save()
          }}
          className="h-8 font-mono text-xs"
        />
      </PopoverContent>
    </Popover>
  )
}

/** What the bar shows of an element: its words' look, its box's look, or both; neither while its panel is open, or for one not edited. */
function shows(hand: Hand | undefined, panel: boolean): { words: boolean; box: boolean } {
  if (hand === undefined || panel) return { words: false, box: false }
  // A box: what holds no words of its own, or is filled or edged (a button, a tag).
  return { words: hand.words, box: !hand.words || hasFill(hand.looks) || hasBorder(hand.looks) }
}

/** Half the bar's width, about: what keeps it whole in the view, centred over its element. */
export function barHalf(hand: Hand | undefined, panel: boolean): number {
  const { words, box } = shows(hand, panel)
  return 44 + (words ? (box ? 160 : 186) : 0) + (box ? 86 : 0)
}

export function ElementBar({
  what,
  hand,
  style,
  panel,
  onStyle,
  onLink,
  onComment,
  onPanel,
}: {
  /** The element, in words: `h1 · Your orders`. */
  what: string
  /** What editing it by hand needs; none for one not edited (a screen): the bar is the bubble alone. */
  hand: Hand | undefined
  style: CSSProperties
  /** The panel of its look is open: the bar is the bubble and Properties alone. */
  panel: boolean
  /** Set the element's own CSS, whole. */
  onStyle: (css: string) => void
  onLink: (href: string) => void
  onComment: () => void
  onPanel: () => void
}) {
  const looks = hand?.looks ?? {}
  const set = (property: string, value: string) => hand && onStyle(withProperty(hand.css, property, value))
  const size = Math.round(Number.parseFloat(looks['font-size'] ?? ''))
  const textStyle = textStyleName(hand?.tag ?? '', looks)
  const align = alignOf(looks['text-align'])
  const AlignIcon = (ALIGNS.find(each => each.value === align) ?? ALIGNS[0]).Icon
  const colour = hexOf(looks['color'] ?? '') ?? '#000000'
  const underlined = /underline/.test(looks['text-decoration-line'] ?? '')
  const { words, box } = shows(hand, panel)
  return (
    <div data-canvas-tools data-selection-bar role="toolbar" aria-label={`${what}: what to do`} onPointerDown={event => event.stopPropagation()} className={cn(BAR, 'absolute z-10 -translate-x-1/2 -translate-y-full cursor-default')} style={style}>
      {words && hand && (
        <>
          <ListPress
            label="Text style"
            shown={<span className="w-16 truncate text-left text-xs">{textStyle}</span>}
            value={textStyle}
            options={TEXT_STYLES.map(each => ({ value: each.name, label: each.name }))}
            onPick={name => onStyle(inTextStyle(hand.css, TEXT_STYLES.find(each => each.name === name)!))}
          />
          <ListPress
            label="Size"
            shown={<span className="w-5 text-left text-xs tabular-nums">{Number.isFinite(size) ? size : ''}</span>}
            value={String(size)}
            options={[...new Set([...SIZES, ...(Number.isFinite(size) ? [size] : [])])].sort((a, b) => a - b).map(each => ({ value: String(each), label: <span className="tabular-nums">{each}</span> }))}
            onPick={to => set('font-size', `${to}px`)}
          />
          <Divider />
        </>
      )}
      {words && hand && (
        <>
          <Press label="Bold" on={isBold(looks)} onClick={() => set('font-weight', isBold(looks) ? '400' : '700')}>
            <Bold aria-hidden className="size-4" />
          </Press>
          <Press label="Italic" on={looks['font-style'] === 'italic'} onClick={() => set('font-style', looks['font-style'] === 'italic' ? 'normal' : 'italic')}>
            <Italic aria-hidden className="size-4" />
          </Press>
          <Press label="Underline" on={underlined} onClick={() => set('text-decoration', underlined ? 'none' : 'underline')}>
            <Underline aria-hidden className="size-4" />
          </Press>
          <ColourPress label="Colour" value={colour} onSet={to => set('color', to)}>
            <span aria-hidden className="size-4 rounded-full ring-1 ring-foreground/30" style={{ backgroundColor: colour }} />
          </ColourPress>
          {!box && <ListPress label="Align" shown={<AlignIcon aria-hidden className="size-4" />} value={align} options={ALIGNS.map(each => ({ value: each.value, label: each.label }))} onPick={to => set('text-align', to)} />}
          {(!box || hand.tag === 'a') && <LinkPress hand={hand} onLink={onLink} />}
          <Divider />
        </>
      )}
      {box && hand && (
        <>
          <BoxLook hand={hand} onStyle={onStyle} />
          <Divider />
        </>
      )}
      <Press label="Comment" onClick={onComment}>
        <MessageSquarePlus aria-hidden className="size-4" />
      </Press>
      {hand && (
        <Press label="Properties" on={panel} onClick={onPanel}>
          <SlidersHorizontal aria-hidden className="size-4" />
        </Press>
      )}
    </div>
  )
}
