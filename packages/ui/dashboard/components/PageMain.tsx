import { createContext, useContext, useState, type ReactNode } from 'react'
import { FocusHome } from '../lib/focus-home.js'
import { useIsMobile } from '../lib/use-mobile.js'
import { PhoneBar, PhoneBarActions, PhoneBarCount } from './PhoneBar.js'

/** What a phone's top bar says of the page shown, as the shell names it; none on a page with a top row of its own. */
export const PhoneBarOf = createContext<{ title: string; onBack?: (() => void) | undefined } | null>(null)

/** The page beside the sidebar: a home for the keyboard, under the phone's top bar where the page has no top row of its own. */
export function PageMain({ children }: { children: ReactNode }) {
  const isMobile = useIsMobile()
  const bar = useContext(PhoneBarOf)
  // The bar's places for the page's count and its press, once the bar is drawn.
  const [count, setCount] = useState<HTMLElement | null>(null)
  const [actions, setActions] = useState<HTMLElement | null>(null)
  return (
    <FocusHome as="main" className="flex min-h-0 min-w-0 flex-1 flex-col">
      {isMobile && bar !== null && <PhoneBar title={bar.title} countSlot={setCount} actionsSlot={setActions} onBack={bar.onBack} />}
      <PhoneBarActions.Provider value={actions}>
        <PhoneBarCount.Provider value={count}>{children}</PhoneBarCount.Provider>
      </PhoneBarActions.Provider>
    </FocusHome>
  )
}
