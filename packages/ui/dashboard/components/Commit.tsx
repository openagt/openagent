import type { ReactNode } from 'react'
import { formatDateTime, formatRelative } from '../lib/format-date.js'
import { shortId } from '../lib/update-notice.js'
import { cn } from '../lib/utils.js'

/**
 * A commit, said one way everywhere (#3182): its short hash, linked to its page where `url` is given,
 * then in brackets what else is known of it: its place under its branch (`main`, `main~3`), a name
 * that moves with each commit, linked to the branch's commits where `branchUrl` is given; when it was
 * released; how many versions `behind` it is. "e3ef5ac (main~3 released 4h ago, 3 versions behind)".
 * A release of npm, the other thing an update can be, is its version: "0.69.7 (released 2d ago)".
 */
export function Commit({ id, url, name, branchUrl, at, behind = 0, className }: { id: string; url?: string | undefined; name?: string | undefined; branchUrl?: string | undefined; at?: string | undefined; behind?: number | undefined; className?: string }) {
  // Each phrase kept whole on a narrow screen: the line breaks between them, never inside "1h ago".
  const age = (name !== undefined || at !== undefined) && (
    <span className="whitespace-nowrap">
      {name !== undefined && <Name url={branchUrl} mono>{name}</Name>}
      {name !== undefined && at !== undefined && ' '}
      {at !== undefined && (
        <>
          {'released '}
          <time dateTime={at} title={formatDateTime(at)}>
            {formatRelative(at)}
          </time>
        </>
      )}
    </span>
  )
  const lag = behind > 0 && <span className="whitespace-nowrap">{`${behind} ${behind === 1 ? 'version' : 'versions'} behind`}</span>
  return (
    <span className={className}>
      <Name url={url} mono={/^[0-9a-f]{7,64}$/.test(id)}>{shortId(id)}</Name>
      {(age || lag) && (
        <>
          {' ('}
          {age}
          {age && lag && ', '}
          {lag}
          {')'}
        </>
      )}
    </span>
  )
}

/** A hash, a place or a version: a link where its page is known, underlined, so it reads as one. */
function Name({ url, mono, children }: { url: string | undefined; mono: boolean; children: ReactNode }) {
  if (url === undefined) return <span className={cn(mono && 'font-mono')}>{children}</span>
  return (
    <a href={url} target="_blank" rel="noreferrer" className={cn('underline underline-offset-2 hover:text-foreground', mono && 'font-mono')}>
      {children}
    </a>
  )
}
