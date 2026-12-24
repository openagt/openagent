import { useId, type CSSProperties } from 'react'
import { cn } from '@openagt/util-ui-elements'
import type { View } from './lib/viewport.js'

// The canvas's dots, React Flow's: a dot every 20 pixels of the canvas, 1px across at 100%, its gap and
// size times the zoom, so zooming out they come closer and smaller, zooming in they spread and grow, at
// every step, and the pan carries them. Our zoom goes far past React Flow's 50% (a design fits at 10 to
// 25%), where they would be grain: as they come from 10 pixels apart to 6 they fade out. Faint, in the
// dashboard's own greys: its faint text's in light (React Flow's #91919a), its strong hairline in dark
// (#555 on #141414).

/** The canvas's ground: 5% of the text's colour on the page's (light: about #f4f4f5; dark: about #141414). */
export const GROUND: CSSProperties = { backgroundColor: 'color-mix(in oklab, var(--color-foreground) 5%, var(--color-background))' }

/** A dot every 20 pixels of the canvas. */
export const DOT_GAP = 20

/** The dots fade out as they come from 10 pixels apart on the screen to 6. */
export const DOT_FADE = { from: 10, to: 6 }

/** A dot's diameter per pixel of the gap on the screen: React Flow's 1px every 20. */
const DOT_SIZE = 1 / 20

export interface DotGrid {
  /** The dots' spacing on the screen: 20 times the zoom. */
  gap: number
  /** Every dot's radius on the screen. */
  radius: number
  /** How much of them is drawn: 1 all, 0 none. */
  opacity: number
  /** Where, on the screen, a dot sits: on the world's origin, wherever the pan and zoom put it. */
  x: number
  y: number
}

const smooth = (t: number): number => {
  const c = Math.min(1, Math.max(0, t))
  return c * c * (3 - 2 * c)
}

/** The dots seen through a view. */
export function dotGrid(view: View): DotGrid {
  const gap = DOT_GAP * view.scale
  const opacity = smooth((gap - DOT_FADE.to) / (DOT_FADE.from - DOT_FADE.to))
  return { gap, radius: (gap * DOT_SIZE) / 2, opacity, x: view.x % gap, y: view.y % gap }
}

/** The dots of the canvas seen through `view`, behind what is drawn after them. */
export function Dots({ view, className }: { view: View; className?: string }) {
  const id = `dots-${useId().replace(/[^\w-]/g, '')}`
  const { gap, radius, opacity, x, y } = dotGrid(view)
  if (opacity <= 0) return null
  // A tile of the gap, its dot a quarter in, so no dot is cut by the tile's edge.
  const at = gap / 4
  return (
    <svg aria-hidden opacity={opacity} className={cn('pointer-events-none absolute inset-0 size-full fill-faint-foreground dark:fill-hairline-strong', className)}>
      <pattern id={id} patternUnits="userSpaceOnUse" x={(x - at) % gap} y={(y - at) % gap} width={gap} height={gap}>
        <circle cx={at} cy={at} r={radius} />
      </pattern>
      <rect width="100%" height="100%" fill={`url(#${id})`} />
    </svg>
  )
}
