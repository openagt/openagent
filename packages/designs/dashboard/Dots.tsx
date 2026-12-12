import { useId, type CSSProperties } from 'react'
import { cn } from '@openagt/ui/module'
import type { View } from './lib/viewport.js'

// The canvas's dots, as Figma's and tldraw's grids: they always go with the zoom and the pan, as
// React Flow's do, and never crowd into grain nor thin out. The grid has levels, a dot every 20, 40,
// 80, 160... pixels of the canvas (and 10, 5... zoomed in past 200%), and draws the one whose dots are
// 20 to 40 pixels apart on the screen, its gap and dots times the zoom. Zooming in past 30 pixels, the
// next level's dots fade in halfway between, and take over as the gap reaches 40; zooming out they fade
// out again, every other dot. A dot is as big as the dots it is seen among are far apart, 1px at 20
// pixels: React Flow's 1px every 20 at 100%. Faint, in the dashboard's own greys: its faint text's in
// light (React Flow's #91919a), its strong hairline in dark (#555 on #141414).

/** The canvas's ground: 5% of the text's colour on the page's (light: about #f4f4f5; dark: about #141414). */
export const GROUND: CSSProperties = { backgroundColor: 'color-mix(in oklab, var(--color-foreground) 5%, var(--color-background))' }

/** A level's dots are drawn from 20 pixels apart on the screen to 40; the levels are 20 × 2^k pixels of the canvas. */
export const DOT_GAP = { least: 20, most: 40 }

/** Where, in a level's spacing on the screen, the next level's dots start to fade in between: they are all in at 40. */
export const DOT_FADE_FROM = 30

/** A dot's diameter per pixel of the spacing it is seen at: 1px at 20. */
const DOT_SIZE = 1 / 20

export interface DotGrid {
  /** The level drawn: a dot every this many pixels of the canvas. */
  level: number
  /** Its dots' spacing on the screen: 20 to 40. */
  gap: number
  /** How far in the next level's dots, halfway between, are: 0 out, 1 in. */
  between: number
  /** Every dot's radius on the screen. */
  radius: number
  /** Where, on the screen, a dot of the level sits: on the world's origin, wherever the pan and zoom put it. */
  x: number
  y: number
}

const smooth = (t: number): number => {
  const c = Math.min(1, Math.max(0, t))
  return c * c * (3 - 2 * c)
}

/** The dots for a view: the level 20 to 40 pixels apart on the screen at its zoom, and how far the next one is in. */
export function dotGrid(view: View): DotGrid {
  // The level whose spacing times the zoom lands in [20, 40): 20 × 2^k, k = ⌈log2(1 / zoom)⌉.
  const k = Math.ceil(-Math.log2(view.scale) - 1e-9)
  const level = DOT_GAP.least * 2 ** k
  const gap = level * view.scale
  const between = smooth((gap - DOT_FADE_FROM) / (DOT_GAP.most - DOT_FADE_FROM))
  // The spacing the dots are seen at: the level's, down to 20 (the next level's, as it takes over) as its dots come in.
  const seen = gap - between * (gap - DOT_GAP.least)
  return { level, gap, between, radius: (seen * DOT_SIZE) / 2, x: view.x % gap, y: view.y % gap }
}

/** The dots of the canvas seen through `view`, behind what is drawn after them. */
export function Dots({ view, className }: { view: View; className?: string }) {
  const id = `dots-${useId().replace(/[^\w-]/g, '')}`
  const { gap, between, radius, x, y } = dotGrid(view)
  // A tile of the level's spacing, its dot a quarter in (no dot cut by the tile's edge), the next
  // level's three halfway between it and its neighbours.
  const at = gap / 4
  const half = at + gap / 2
  return (
    <svg aria-hidden className={cn('pointer-events-none absolute inset-0 size-full fill-faint-foreground dark:fill-hairline-strong', className)}>
      <pattern id={id} patternUnits="userSpaceOnUse" x={(x - at) % gap} y={(y - at) % gap} width={gap} height={gap}>
        <circle cx={at} cy={at} r={radius} />
        {between > 0 && (
          <g fillOpacity={between}>
            <circle cx={half} cy={at} r={radius} />
            <circle cx={at} cy={half} r={radius} />
            <circle cx={half} cy={half} r={radius} />
          </g>
        )}
      </pattern>
      <rect width="100%" height="100%" fill={`url(#${id})`} />
    </svg>
  )
}
