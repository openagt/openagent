import { useId, type CSSProperties } from 'react'
import { cn } from '@openagt/ui/module'
import type { View } from './lib/viewport.js'

// The canvas's dots, as React Flow's Background draws its `dots` variant at 100%, but closer: a 1px
// dot every 16 pixels of the screen at every zoom, so they read as dots however small the boards are
// drawn. They move with the pan and around the zoom's anchor: the world's origin is always on a dot.
// Faint, in the dashboard's own greys: its faint text's in light (React Flow's #91919a), its strong
// hairline in dark (#555 on #141414).

/** The canvas's ground: 5% of the text's colour on the page's (light: about #f4f4f5; dark: about #141414). */
export const GROUND: CSSProperties = { backgroundColor: 'color-mix(in oklab, var(--color-foreground) 5%, var(--color-background))' }

/** The dots' spacing and radius, in screen pixels at every zoom: a 1px dot every 16. */
export const DOT_GAP = 16
export const DOT_RADIUS = 0.5

/** Where the dots' tile starts on the screen for a view: on the world's origin, wherever the pan and zoom put it. */
export function dotOffset(view: View): { x: number; y: number } {
  return { x: view.x % DOT_GAP, y: view.y % DOT_GAP }
}

/** The dots of the canvas seen through `view`, behind what is drawn after them. */
export function Dots({ view, className }: { view: View; className?: string }) {
  const id = `dots-${useId().replace(/[^\w-]/g, '')}`
  const { x, y } = dotOffset(view)
  return (
    <svg aria-hidden className={cn('pointer-events-none absolute inset-0 size-full fill-faint-foreground dark:fill-hairline-strong', className)}>
      <pattern id={id} patternUnits="userSpaceOnUse" x={x} y={y} width={DOT_GAP} height={DOT_GAP}>
        <circle cx={DOT_RADIUS} cy={DOT_RADIUS} r={DOT_RADIUS} />
      </pattern>
      <rect width="100%" height="100%" fill={`url(#${id})`} />
    </svg>
  )
}
