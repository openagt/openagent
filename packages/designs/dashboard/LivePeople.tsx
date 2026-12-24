import { Tooltip, TooltipContent, TooltipTrigger } from '@openagt/util-ui-elements'
import type { Present } from './lib/live.js'

// The others on a design, as the canvas and its header draw them: each one's cursor where their
// pointer is, with their name, and their pictures together in the header.

/** Someone else's pointer on the canvas, at `x`, `y` of the canvas's box: an arrow in their colour and their name. */
export function LiveCursor({ present, x, y, agent = false }: { present: Pick<Present, 'person' | 'colour'>; x: number; y: number; agent?: boolean }) {
  const name = present.person.name ?? present.person.login
  return (
    <div {...(agent ? { 'data-agent-cursor': '' } : { 'data-live-cursor': present.person.login })} aria-hidden className="pointer-events-none absolute top-0 left-0 z-20 transition-transform duration-100 ease-linear" style={{ transform: `translate(${x}px, ${y}px)` }}>
      <svg width="16" height="18" viewBox="0 0 16 18" className="drop-shadow-sm">
        <path d="M1 1 L1 15 L5 11.5 L8 17 L10.5 16 L7.6 10.4 L13 10 Z" fill={present.colour} stroke="white" strokeWidth="1.25" strokeLinejoin="round" />
      </svg>
      <span className="absolute top-4 left-3 rounded-full px-1.5 py-px text-[11px] leading-4 font-medium whitespace-nowrap text-white shadow-sm" style={{ backgroundColor: present.colour }}>
        {name}
      </span>
    </div>
  )
}

/** The colour of the agent's cursor: none of the people's. */
export const AGENT_COLOUR = '#e8590c'

/** The agent's cursor, as claude.ai's canvas draws Claude's: by the pin of the ask it works on, with its session's name. */
export function AgentCursor({ name, x, y }: { name: string; x: number; y: number }) {
  return <LiveCursor present={{ person: { login: 'agent', name }, colour: AGENT_COLOUR }} x={x} y={y} agent />
}

/** The most pictures shown before the rest are counted. */
const SHOWN = 4

/** Who else has the design open: a picture each, ringed in their cursor's colour; one person open twice is shown once. Their names in the group's tooltip, the dashboard's own. */
export function PeopleHere({ others }: { others: readonly Present[] }) {
  const people = [...new Map(others.map(present => [present.person.login.toLowerCase(), present])).values()]
  if (people.length === 0) return null
  const words = `Also here: ${people.map(present => present.person.name ?? present.person.login).join(', ')}`
  return (
    <Tooltip>
      <TooltipTrigger render={<div role="group" aria-label={words} tabIndex={0} className="focus-ring flex items-center -space-x-1.5 rounded-full" />}>
        {people.slice(0, SHOWN).map(present => (
          <span key={present.person.login} className="relative inline-flex size-6 items-center justify-center overflow-hidden rounded-full bg-muted text-[11px] font-medium ring-2" style={{ ['--tw-ring-color' as string]: present.colour }}>
            {present.person.avatar ? <img src={present.person.avatar} alt="" className="size-full object-cover" /> : (present.person.name ?? present.person.login).slice(0, 1).toUpperCase()}
          </span>
        ))}
        {people.length > SHOWN && <span className="relative inline-flex size-6 items-center justify-center rounded-full bg-muted text-[11px] font-medium ring-2 ring-card">+{people.length - SHOWN}</span>}
      </TooltipTrigger>
      <TooltipContent>{words}</TooltipContent>
    </Tooltip>
  )
}
