import { useId, type CSSProperties } from 'react'
import { cn } from '@openagt/ui/module'
import type { View } from './lib/viewport.js'

// The canvas's dots, as React Flow's Background draws its `dots` variant but closer: a 1px dot every
// 16 pixels of the canvas, both times the zoom and moved by the pan, so the dots go with the boards;
// zoomed out they get closer, small and faint, none skipped. Faint, in the dashboard's own greys: its
// faint text's in light (React Flow's #91919a), its strong hairline in dark (#555 on #141414).

/** The canvas's ground: 5% of the text's colour on the page's (light: about #f4f4f5; dark: about #141414). */
export const GROUND: CSSProperties = { backgroundColor: 'color-mix(in oklab, var(--color-foreground) 5%, var(--color-background))' }

/** The dots' spacing and radius on the canvas, in its pixels: a 1px dot every 16. */
export const DOT_GAP = 16
export const DOT_RADIUS = 0.5

/** A dot drawn smaller than this, in screen pixels, is not seen: none are drawn. */
const UNSEEN_RADIUS = 0.05

/** The dots' pattern on the screen for a view: their spacing and radius times its zoom, its tile's corner where the pan puts it. */
export function dotPattern(view: View): { gap: number; radius: number; x: number; y: number } {
  const gap = DOT_GAP * view.scale
  return { gap, radius: DOT_RADIUS * view.scale, x: view.x % gap, y: view.y % gap }
}

/** The dots of the canvas seen through `view`, behind what is drawn after them. */
export function Dots({ view, className }: { view: View; className?: string }) {
  const id = `dots-${useId().replace(/[^\w-]/g, '')}`
  const { gap, radius, x, y } = dotPattern(view)
  if (radius < UNSEEN_RADIUS) return null
  return (
    <svg aria-hidden className={cn('pointer-events-none absolute inset-0 size-full fill-faint-foreground dark:fill-hairline-strong', className)}>
      <pattern id={id} patternUnits="userSpaceOnUse" x={x} y={y} width={gap} height={gap}>
        <circle cx={radius} cy={radius} r={radius} />
      </pattern>
      <rect width="100%" height="100%" fill={`url(#${id})`} />
    </svg>
  )
}
