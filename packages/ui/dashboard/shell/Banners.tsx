import { useCallback, useRef, useState } from 'react'
import { TriangleAlert } from 'lucide-react'
import { ModuleSlot } from '../components/ModulePageView.js'
import { TopStrip } from '../components/TopStrip.js'
import { INSTALLED_RESTARTS, type useDaemonHealth } from '../lib/use-daemon-health.js'
import type { MountedView } from '../lib/use-modules.js'

// The line across the top: the daemon's when it does not answer, else the first of the modules' that shows.

const bannerKey = (banner: { package: string; id: string }) => `${banner.package}:${banner.id}`

/** Which of the modules' banners is in view, the first that says it shows, and how each says it. */
export function useBannerInView(banners: MountedView<'app.banner'>[]) {
  // The modules' lines across the top (`app.banner`), each saying whether it shows: the first that
  // does takes the room the daemon's banner takes, under nothing but that one.
  const [bannersShown, setBannersShown] = useState<ReadonlySet<string>>(() => new Set())
  const shownBy = useRef(new Map<string, (shown: boolean) => void>())
  const bannerShown = useCallback((key: string) => {
    let said = shownBy.current.get(key)
    if (!said) {
      said = shown => setBannersShown(was => (was.has(key) === shown ? was : shown ? new Set([...was, key]) : new Set([...was].filter(one => one !== key))))
      shownBy.current.set(key, said)
    }
    return said
  }, [])
  return { inView: banners.map(bannerKey).find(key => bannersShown.has(key)), bannerShown }
}

/** The modules' banners, drawn while OpenAgent answers: each mounted, so it can say when it shows, the first that does alone in view. */
export function ModuleBanners({ banners, inView, bannerShown, pinned }: { banners: MountedView<'app.banner'>[]; pinned: boolean } & ReturnType<typeof useBannerInView>) {
  return banners.map(banner => (
    <div key={bannerKey(banner)} className={bannerKey(banner) === inView ? 'contents' : 'hidden'}>
      <ModuleSlot package={banner.package} label={`${banner.package} banner`}>
        <banner.View shown={bannerShown(bannerKey(banner))} pinned={pinned} />
      </ModuleSlot>
    </div>
  ))
}

/** What the daemon's silence is, said across the top of every page. */
export function DaemonBanner({ daemon, pinned }: { daemon: ReturnType<typeof useDaemonHealth>; pinned: boolean }) {
  return (
    <TopStrip role="alert" pinned={pinned}>
      {/* The banners' strip: a tinted fill with no edge, its mark in the warning's colour, its words in the text's. One
          line high on every screen (`--top-banner`): a phone draws its first sentence and says the rest to a screen reader. */}
      <div className="flex h-full items-center gap-2 bg-warning/10 px-4 text-sm">
        <TriangleAlert className="size-4 shrink-0 text-warning" aria-hidden />
        {daemon === 'stopped' ? (
          <span className="min-w-0 max-md:truncate">
            OpenAgent has stopped.
            <span className="max-md:sr-only">
              {' '}
              Start it again with <code className="font-mono">openagent</code> in a terminal; {INSTALLED_RESTARTS}.
            </span>
          </span>
        ) : daemon === 'offline' ? (
          <span className="min-w-0 max-md:truncate">
            This device is offline.
            <span className="max-md:sr-only"> OpenAgent runs on another computer and may still be working: this page reconnects by itself.</span>
          </span>
        ) : daemon === 'unreachable' ? (
          <span className="min-w-0 max-md:truncate">
            Can’t reach OpenAgent: check your connection.
            <span className="max-md:sr-only">
              {' '}
              If that is fine, OpenAgent may have stopped: start it again with <code className="font-mono">openagent</code> on its computer.
            </span>
          </span>
        ) : (
          <span className="min-w-0 max-md:truncate">
            OpenAgent is not answering — retrying.
            <span className="max-md:sr-only"> Nothing can be sent, started, stopped, answered or published until it is back.</span>
          </span>
        )}
      </div>
    </TopStrip>
  )
}
