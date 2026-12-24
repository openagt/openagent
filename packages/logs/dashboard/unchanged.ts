import { useRef } from 'react'

// A list draws each of its rows again whenever the list itself is drawn, though almost every time
// no row shows anything new: on one load of a session's page the sidebar's list of sessions was
// drawn 12 times, 1,296 rows and their tooltips, about a third of what the page's thread did. A
// row made with `memo(Row, unchanged)` is drawn again only when what it is handed changed. Its
// list makes that data anew at each draw (a row's pull requests, its person's account), so the
// data is compared by what it holds; what a row does when pressed is handed to it by `usePresses`,
// the same function at each draw.

/** Whether `a` and `b` hold the same: plain data by what is in it, anything else (a function, an element) only when it is the very same. */
export function unchanged(a: unknown, b: unknown): boolean {
  if (Object.is(a, b)) return true
  if (typeof a !== 'object' || typeof b !== 'object' || a === null || b === null) return false
  if (Array.isArray(a) || Array.isArray(b)) return Array.isArray(a) && Array.isArray(b) && a.length === b.length && a.every((item, at) => unchanged(item, b[at]))
  if (Object.getPrototypeOf(a) !== Object.prototype || Object.getPrototypeOf(b) !== Object.prototype) return false
  const keys = Object.keys(a)
  return keys.length === Object.keys(b).length && keys.every(key => Object.hasOwn(b, key) && unchanged((a as Record<string, unknown>)[key], (b as Record<string, unknown>)[key]))
}

/**
 * What each row of a list does when pressed, by the row's key: the same function at every draw of
 * the list, which does what `now` answers for that key at the moment of the press. A key `now`
 * answers nothing for does nothing.
 */
export function usePresses<A extends unknown[]>(now: (key: string) => ((...args: A) => void) | undefined): (key: string) => (...args: A) => void {
  const latest = useRef(now)
  latest.current = now
  const kept = useRef(new Map<string, (...args: A) => void>())
  return key => {
    let press = kept.current.get(key)
    if (!press) kept.current.set(key, (press = (...args) => latest.current(key)?.(...args)))
    return press
  }
}
