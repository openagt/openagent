import { useId, type CSSProperties } from 'react'
import { cn } from '@openagt/ui/module'
import type { View } from './lib/viewport.js'

// The canvas's dots, as React Flow's Background draws its `dots` variant at 100% (reactflow.dev's
// hero): a 1px dot every 20 pixels, moved by the pan so they go with the boards. Boards are big and
// sit well under 100%, where React Flow's dots, shrinking with the zoom, would crowd into grain: so
// below 100% ours keep that look. From 100% to 200% they grow with the zoom as React Flow's do, and
// past 200% (React Flow's most) keep the look they have there, a 2px dot every 40. Faint, in the
// dashboard's own greys: its faint text's in light (React Flow's #91919a), its strong hairline in
// dark (#555 on #141414).

/** The canvas's ground: 5% of the text's colour on the page's (light: about #f4f4f5; dark: about #141414). */
export const GROUND: CSSProperties = { backgroundColor: 'color-mix(in oklab, var(--color-foreground) 5%, var(--color-background))' }

/** The dots' spacing and radius at 100%, React Flow's own: a 1px dot every 20. */
export const DOT_GAP = 20
export const DOT_RADIUS = 0.5

/** The zooms the dots grow with, 100% to React Flow's most: past them, the dots look as they do there. */
export const DOT_ZOOMS = { least: 1, most: 2 }

/** The dots' pattern on the screen for a view: their spacing and radius times its zoom (kept within {@link DOT_ZOOMS}), its tile's corner where the pan puts it. */
export function dotPattern(view: View): { gap: number; radius: number; x: number; y: number } {
  const zoom = Math.min(DOT_ZOOMS.most, Math.max(DOT_ZOOMS.least, view.scale))
  const gap = DOT_GAP * zoom
  return { gap, radius: DOT_RADIUS * zoom, x: view.x % gap, y: view.y % gap }
}

/** The dots of the canvas seen through `view`, behind what is drawn after them. */
export function Dots({ view, className }: { view: View; className?: string }) {
  const id = `dots-${useId().replace(/[^\w-]/g, '')}`
  const { gap, radius, x, y } = dotPattern(view)
  return (
    <svg aria-hidden className={cn('pointer-events-none absolute inset-0 size-full fill-faint-foreground dark:fill-hairline-strong', className)}>
      <pattern id={id} patternUnits="userSpaceOnUse" x={x} y={y} width={gap} height={gap}>
        <circle cx={radius} cy={radius} r={radius} />
      </pattern>
      <rect width="100%" height="100%" fill={`url(#${id})`} />
    </svg>
  )
}
