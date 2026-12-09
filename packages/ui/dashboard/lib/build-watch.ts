import { useSyncExternalStore } from 'react'
import { overlayOpen } from './shortcut.js'

/**
 * An open page and the OpenAgent it talks to, across an update (#2452): every answer of OpenAgent's
 * says the build it serves (`BUILD_HEADER`, `src/dashboard/build-id.ts`); the first the page hears,
 * as it loads, is its own. One that says another runs old code against a new OpenAgent: it reloads (a full page load)
 * itself when nothing would be lost (nothing typed in a box, no dialog open, no change on its way:
 * `rpc.ts`), else says so in one line with a Reload press, and reloads at the next answer that
 * finds it safe.
 */

/** The header that carries the build OpenAgent serves. */
export const BUILD_HEADER = 'x-openagent-build'

/** The boxes a person types into: a control's hidden form value (`aria-hidden`) is none. */
const BOXES = ['textarea', 'input:not([type])', ...['text', 'search', 'email', 'url', 'password', 'tel', 'number'].map(type => `input[type="${type}"]`)]
  .map(box => `${box}:not([aria-hidden="true"]):not([readonly]):not([disabled])`)
  .join(', ')

/** Nothing would be lost by a reload: no box holds words, no dialog of the kit is open (`data-overlay`). */
export function safeToReload(doc: Document = document): boolean {
  if (overlayOpen()) return false
  for (const box of doc.querySelectorAll<HTMLInputElement | HTMLTextAreaElement>(BOXES)) if (box.value.trim() !== '') return false
  for (const editable of doc.querySelectorAll('[contenteditable="true"], [contenteditable=""]')) if ((editable.textContent ?? '').trim() !== '') return false
  return true
}

let mine: string | undefined
let outdated = false
const listeners = new Set<() => void>()

/** What OpenAgent said its build is, on an answer. */
export function heardBuild(build: string | null, deps: { safe?: () => boolean; reload?: () => void } = {}): void {
  if (!build) return
  mine ??= build
  if (build === mine) return
  if ((deps.safe ?? safeToReload)()) {
    console.info(`[openagent] OpenAgent serves build ${build}, this page ${mine}: reloading`)
    return (deps.reload ?? (() => location.reload()))()
  }
  if (!outdated) console.info(`[openagent] OpenAgent serves build ${build}, this page ${mine}: a reload would lose something, so it waits`)
  if (outdated) return
  outdated = true
  for (const listener of listeners) listener()
}

/** Whether OpenAgent runs another build than the page, which the person has not reloaded yet. */
export function useOutdatedPage(): boolean {
  return useSyncExternalStore(
    listener => (listeners.add(listener), () => void listeners.delete(listener)),
    () => outdated,
  )
}

/** For tests: forget the build heard. */
export function resetBuildWatch(): void {
  mine = undefined
  outdated = false
}
