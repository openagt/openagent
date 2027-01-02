import { createRoot } from 'react-dom/client'
import './tailwind.css'
import './lib/fonts.js'
import { AppFrame } from './components/AppFrame.js'
import { App } from './App.js'
import { TeamSignInPage } from './components/TeamSignIn.js'
import { reloadOutdated } from './lib/build-watch.js'
import { workAroundPageTranslation } from './lib/page-translation.js'
import { workAroundPlainHttpClipboard } from './lib/plain-http-clipboard.js'
import { preloadModules } from './lib/use-modules.js'
import { workAroundVimiumEscape } from './lib/vimium-escape.js'
import { readTeamState, setDrawnSignedIn, TeamContext, useTeamState, type TeamState } from './lib/team.js'
import type { ReactNode } from 'react'

// The dashboard's entry point. Everything here is the browser's: OpenAgent serves a static
// `index.html` plus fingerprinted assets and answers RPCs, and the app routes itself client-side
// off the URL (lib/use-route.ts).
//
// This used to be Vike, whose net contribution was emitting that one `index.html` — the rest of it
// (`+config`, a catch-all `+route` whose return value was never read, an `+onBeforePrerenderStart`
// naming the single URL to prerender) was scaffolding for a prerender that had one page in it.
// Plain Vite emits the same file from the `index.html` beside this one.
//
// No StrictMode: the live feed, the polls and the theme listener all mount real subscriptions, and
// double-invoking them buys nothing here that the tests do not already cover.
// A file split off the page that it loads late (a grammar of the code colours, say) and did not
// load: one of an old build, gone since OpenAgent was updated, reloads the page into the new one.
addEventListener('vite:preloadError', event => {
  if (reloadOutdated()) event.preventDefault()
})
// The Esc that Vimium keeps from a popup's field closes the popup all the same (#2804).
workAroundVimiumEscape()
// A page the browser translates goes on changing.
workAroundPageTranslation()
// Over plain http the browser has no clipboard for the page: its presses that copy work all the same.
workAroundPlainHttpClipboard()

const root = document.getElementById('root')
if (!root) throw new Error('no #root in index.html')

preloadModules()

// Team mode first (lib/team.ts): on a shared computer a browser not signed in gets the sign-in and
// nothing of the dashboard. The document's loading frame stays in place while this read is out.
void readTeamState().then(team => {
  const signedOut = team.on && team.person === undefined
  setDrawnSignedIn(!signedOut)
  createRoot(root).render(
    team.on && signedOut ? (
      <TeamSignInPage team={team} />
    ) : (
      <Team first={team}>
        <AppFrame>
          <App />
        </AppFrame>
      </Team>
    ),
  )
})

/** The team's state for the dashboard's parts that show it: the person's menu, Settings › Team. */
function Team({ first, children }: { first: TeamState; children: ReactNode }) {
  const value = useTeamState(first)
  return <TeamContext.Provider value={value}>{children}</TeamContext.Provider>
}
