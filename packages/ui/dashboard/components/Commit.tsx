import { cn } from '@openagt/util-ui-elements'
import { shortId } from '../lib/update-notice.js'

/**
 * A commit, named one way everywhere: by its place under its branch (`main`, `main~3`) where that is
 * known, else its short hash, in mono; linked to its page, and underlined, so it reads as a link,
 * where `url` is given. A release of npm, the other thing an update can be, is its version, not in mono.
 */
export function Commit({ id, name, url, className }: { id: string; name?: string | undefined; url?: string | undefined; className?: string }) {
  const said = name ?? shortId(id)
  const look = cn(/^[0-9a-f]{7,64}$/.test(id) && 'font-mono', className)
  if (url === undefined) return <span className={look}>{said}</span>
  return (
    <a href={url} target="_blank" rel="noreferrer" className={cn('underline underline-offset-2 hover:text-foreground', look)}>
      {said}
    </a>
  )
}
