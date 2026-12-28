import { useState, type ReactNode } from 'react'
import { cn } from '../lib/utils.js'
import { useIsMobile } from '../lib/use-mobile.js'
import { BoxNotes, ComposerShape } from './ComposerFrame.js'
import { TopBar } from './TopBar.js'

/**
 * The page under its top bar: the question, and under it the box with what stands under the box.
 * From 768px up they are one group in the middle, a little above the centre (more room is kept
 * under the group than over it), and a group taller than the page scrolls from its top. There the
 * box's notes (what would stop a run, why a Start was refused) are laid between the question and the
 * box: the question and the notes are one stack standing on the box, so a note lifts the question
 * into the room over the group, and neither hides the other, nor does the box move. On a phone the
 * box is at the bottom and the question in the middle of the room over it, the notes over the page
 * right above the box.
 */
export function LauncherFrame({ question, children }: { question?: string; children: ReactNode }) {
  const isMobile = useIsMobile()
  const [notes, setNotes] = useState<HTMLElement | null>(null)
  const heading = question !== undefined && <h2 className={cn('text-center font-medium text-balance break-words', isMobile ? 'text-xl' : 'mb-6 text-2xl tracking-[-0.015em]')}>{question}</h2>
  return (
    <div className="scrollbar-thin scrollbar-gutter-stable flex min-h-0 flex-1 flex-col overflow-y-auto">
      <div data-testid="home-middle" className={cn('flex shrink-0 flex-col', isMobile ? 'flex-1' : 'my-auto pt-6 pb-[14vh]')}>
        {/* The question's room, a line of it, is kept while it is not known yet, so the box does not step down under it. 24 over the box, 8 of them the form's own. */}
        <div className={cn('relative mx-auto flex w-full max-w-3xl flex-col justify-center px-4', isMobile ? 'min-h-7 flex-1 py-4' : 'mb-4 min-h-8')}>
          {/* The scale's largest steps: a page's title from 768px up, a title on a phone. */}
          {isMobile ? (
            heading
          ) : (
            // Standing on the box: the room's 16 and the form's 8 down to it. The question 24 over the box, or over the first note, the notes 12 over the box (their own).
            <div data-testid="home-question" className="absolute inset-x-4 -bottom-6 flex flex-col">
              {heading}
              <div ref={setNotes} />
            </div>
          )}
        </div>
        <div className="shrink-0">
          <BoxNotes.Provider value={isMobile ? null : notes}>{children}</BoxNotes.Provider>
        </div>
      </div>
    </div>
  )
}

/**
 * The launcher while the projects are read, so the address cannot yet say which project it is: its
 * top bar's row and its box's shape where the box will stand.
 */
export function LauncherShape() {
  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <TopBar>
        <div className="h-11" />
      </TopBar>
      <LauncherFrame>
        <div className="mx-auto w-full max-w-3xl px-4 pt-2 pb-4">
          <ComposerShape />
        </div>
      </LauncherFrame>
    </div>
  )
}
