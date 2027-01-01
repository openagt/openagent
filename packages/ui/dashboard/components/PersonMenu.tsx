import { useState } from 'react'
import { LogOut } from 'lucide-react'
import type { Person } from '../rpc/person.js'
import { usePerson } from '../lib/use-person.js'
import { signOut, useTeam } from '../lib/team.js'
import { DropdownMenu, DropdownMenuContent, DropdownMenuGroup, DropdownMenuItem, DropdownMenuLabel, DropdownMenuSeparator, DropdownMenuTrigger } from './ui/dropdown-menu.js'
import { ThemeSubmenu } from './ThemeSubmenu.js'
import { personLetters } from './PersonMark.js'
import { cn } from '../lib/utils.js'

// The foot of the projects' rail: the person at this dashboard, their picture, which opens their
// menu: their whole name, the theme, and on a
// computer shared by a team, Sign out; nothing more (his pick, 2026-12-10): Settings is the gear right
// above it, every update is said there, and what needs setting up on this computer is the Overview's
// checklist. The accounts a session takes are picked where the session is started, beside the message box,
// for the computer it goes to. The name and the picture are the person's own, set in Settings › Profile
// (`onPerson`); with no picture, the two letters their sessions are marked with.

/** A person's picture, or the letters of their mark beside their sessions. */
export function Avatar({ person, size = 'size-5 text-xs', className }: { person: Person | null; size?: string; className?: string }) {
  // A picture that does not load leaves the letters, never a broken image.
  const [broken, setBroken] = useState(false)
  const picture = person?.avatar && !broken ? person.avatar : undefined
  return (
    <span aria-hidden className={cn('shrink-0', className)}>
      <span className={`flex ${size} items-center justify-center overflow-hidden rounded-full bg-muted-foreground/15 font-medium text-foreground`}>
        {picture ? <img src={picture} alt="" referrerPolicy="no-referrer" className="h-full w-full object-cover" onError={() => setBroken(true)} /> : person ? personLetters(person.name) : null}
      </span>
    </span>
  )
}

/** The person's picture at the foot of the projects' rail, their menu to its right. */
export function PersonMenu() {
  // On a computer shared by a team, the person is who signed in with GitHub (`onPerson`), and the menu signs them out.
  const { person } = usePerson()
  const { team } = useTeam()
  const signedIn = team.on ? team.person : undefined
  return (
    <DropdownMenu>
      <DropdownMenuTrigger
        aria-label={person ? `${person.name}: your menu` : 'Your menu'}
        className="focus-ring flex size-11 items-center justify-center rounded-full transition-colors hover:bg-foreground/6 data-[popup-open]:bg-foreground/8"
      >
        <Avatar person={person} size="size-8 text-xs" />
      </DropdownMenuTrigger>
      {/* As wide as its longest line, from 224 up to 320: a longer line goes onto a second one, never cut. */}
      <DropdownMenuContent side="right" align="end" className="w-max min-w-56 max-w-80">
        {person && (
          <>
            <DropdownMenuGroup>
              <DropdownMenuLabel className="flex flex-col font-normal">
                <span className="font-medium text-foreground">{person.name}</span>
                {person.login && <span className="font-normal">@{person.login}</span>}
              </DropdownMenuLabel>
            </DropdownMenuGroup>
            <DropdownMenuSeparator />
          </>
        )}
        <ThemeSubmenu />
        {signedIn && team.on && (
          <>
            <DropdownMenuSeparator />
            <DropdownMenuItem onClick={() => void signOut()}>
              <LogOut className="size-4 shrink-0 text-muted-foreground" aria-hidden />
              Sign out of {team.name}
            </DropdownMenuItem>
          </>
        )}
      </DropdownMenuContent>
    </DropdownMenu>
  )
}
