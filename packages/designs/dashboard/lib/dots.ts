import type { CSSProperties } from 'react'

// The canvas's ground, as the mock has it: a light grey, a soft dot every 20 or so pixels, so the
// boards stand out and the dots recede. Mixed from the theme's own text and page colours, so the
// dark theme has the same: a ground a shade off the page's, its dots faint.

/** The ground: 5% of the text's colour on the page's (light: about #f4f4f5). */
const GROUND = 'color-mix(in oklab, var(--color-foreground) 5%, var(--color-background))'
/** A dot: 18% of the text's colour on the page's (light: about #d4d4d8). */
const DOT = 'color-mix(in oklab, var(--color-foreground) 18%, var(--color-background))'

/** The dots' spacing on the canvas, in its pixels. */
export const DOT_GAP = 20

/** The fewest screen pixels between two dots: zoomed out, every other dot goes, so they never crowd. */
const MIN_GAP = 18

/** The dots' spacing on the screen at `scale`: the canvas's, doubled until it is at least {@link MIN_GAP}. */
export function dotGap(scale: number): number {
  let gap = DOT_GAP * scale
  while (gap < MIN_GAP) gap *= 2
  return gap
}

/** The ground and its dots, `gap` apart, the grid's corner at (x, y). */
export function dotted(gap: number, x = 0, y = 0): CSSProperties {
  return {
    backgroundColor: GROUND,
    backgroundImage: `radial-gradient(circle, ${DOT} 1px, transparent 1.4px)`,
    backgroundSize: `${gap}px ${gap}px`,
    backgroundPosition: `${x}px ${y}px`,
  }
}
