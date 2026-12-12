import { useState, type CSSProperties, type ReactNode } from 'react'
import { AlignCenter, AlignJustify, AlignLeft, AlignRight, Bold, ChevronDown, Italic, Link2, MessageSquarePlus, SlidersHorizontal, Underline } from 'lucide-react'
import { Button, DropdownMenu, DropdownMenuContent, DropdownMenuRadioGroup, DropdownMenuRadioItem, DropdownMenuTrigger, Input, MenuTick, Popover, PopoverContent, PopoverTrigger, Tooltip, TooltipContent, TooltipTrigger, buttonVariants, cn } from '@openagt/ui/module'
import type { Hand } from '../src/bridge.js'
import { hexOf, inTextStyle, TEXT_STYLES, textStyleOf, withProperty } from './lib/css.js'

// The small bar over an element picked on a board, as claude.ai's canvas has it: for words, their
// text style and size; bold, italic, underline, colour, align and a link's address; then the bubble,
// which opens a comment on it, and Properties, which opens the panel of all of its look. Each
// change is set on the element's own CSS, shown on the board at once and written into its file.
// While the panel is open, the bar is the bubble and Properties alone.

const BAR = 'flex items-center gap-0.5 rounded-lg bg-card p-1 shadow-md ring-1 ring-hairline'

/** The sizes of type the bar offers, in pixels. */
const SIZES = [12, 14, 16, 18, 20, 24, 28, 32, 40, 48, 64, 72] as const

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
  const textStyle = textStyleOf(looks)
  const align = alignOf(looks['text-align'])
  const AlignIcon = (ALIGNS.find(each => each.value === align) ?? ALIGNS[0]).Icon
  const colour = hexOf(looks['color'] ?? '') ?? '#000000'
  const underlined = /underline/.test(looks['text-decoration-line'] ?? '')
  const full = hand !== undefined && !panel
  return (
    <div data-canvas-tools data-selection-bar role="toolbar" aria-label={`${what}: what to do`} onPointerDown={event => event.stopPropagation()} className={cn(BAR, 'absolute z-10 -translate-x-1/2 -translate-y-full cursor-default')} style={style}>
      {full && hand.words && (
        <>
          <ListPress
            label="Text style"
            shown={<span className="w-16 truncate text-left text-xs">{textStyle?.name ?? 'Custom'}</span>}
            value={textStyle?.name ?? ''}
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
      {full && (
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
          <Tooltip>
            <TooltipTrigger render={<label className={cn(buttonVariants({ variant: 'ghost', size: 'icon-sm' }), 'relative cursor-pointer')} />}>
              <span aria-hidden className="size-4 rounded-full ring-1 ring-foreground/30" style={{ backgroundColor: colour }} />
              <input type="color" aria-label="Colour" value={colour} onChange={event => set('color', event.target.value)} className="absolute inset-0 cursor-pointer opacity-0" />
            </TooltipTrigger>
            <TooltipContent>Colour</TooltipContent>
          </Tooltip>
          <ListPress label="Align" shown={<AlignIcon aria-hidden className="size-4" />} value={align} options={ALIGNS.map(each => ({ value: each.value, label: each.label }))} onPick={to => set('text-align', to)} />
          <LinkPress hand={hand} onLink={onLink} />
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
