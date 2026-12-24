import type { ReactElement, ReactNode } from 'react'
import { Tooltip, TooltipContent, TooltipTrigger } from '@openagt/util-ui-elements'

/**
 * The rail's tooltip, as Discord's rail names a server (his asks, 12-02): a box of its own, its name large,
 * its point 2 from the square. For a press as wide as the rail, its 40 square in its middle (a module's
 * press on the rail too: "Add a project"), so the point is as near every square.
 */
export function RailTip({ label, children }: { label: ReactNode; children: ReactElement }) {
  return (
    <Tooltip>
      <TooltipTrigger render={children} />
      <TooltipContent side="right" sideOffset={-3} arrow className="rounded-lg px-3 py-1.5 text-base font-semibold shadow-xl">
        {label}
      </TooltipContent>
    </Tooltip>
  )
}
