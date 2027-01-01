import { useEffect, useLayoutEffect, useRef, useState, type KeyboardEvent, type RefObject } from 'react'
import { createPortal } from 'react-dom'
import { AppWindow, Bug, Camera, Check, ChevronDown, CircleDot, ExternalLink, Image as ImageIcon, Monitor, Play, Send, SquareDashed, Video, X, type LucideIcon } from 'lucide-react'
import { CodeWords, ACCOUNTS_SETTINGS, Button, ButtonLink, cn, Dialog, DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger, ImageViewer, Input, inPlace, OptionLabel, Textarea, useModuleHost } from '@openagt/ui/module'
import { reporterLine, TEXT_MAX, TITLE_MAX } from '../src/body.js'
import { GH_UPDATE_URL, REPOSITORY, type CannotAttach } from '../src/repository.js'
import type { Account } from '../src/server.js'
import { OWN } from './capture.js'
import type { Attachment, Draft } from './draft.js'
import { NEEDS_SECURE } from './share.js'
import type { Ended } from './submit.js'

// The report as it is written (#2768, the mock's boards 1 and 4): a panel beside the rail's press,
// with a title, the text, what was captured under it, and Capture, whose menu offers each way of
// taking a picture, and a video. Its foot says which account it goes out as and that it is public,
// beside Post; once posted, it says as which issue, with its link. It is no popover: it stays open
// while the person looks at the page they write about, until its X, Esc, or the press again.

/** A way of capturing the dashboard, as the Capture menu offers it. */
export type CaptureKind = 'page' | 'area' | 'screen' | 'record'

/** The menu's choices; `shared` ones go through the browser's share prompt, which a plain http address has none of. */
const CAPTURES: { kind: CaptureKind; label: string; about: string; icon: LucideIcon; shared?: true }[] = [
  { kind: 'page', label: 'Page', about: 'This page as you see it', icon: AppWindow },
  { kind: 'area', label: 'Area', about: 'The part of the page you select', icon: SquareDashed },
  { kind: 'screen', label: 'Screen', about: 'A window or your whole screen', icon: Monitor, shared: true },
  { kind: 'record', label: 'Record', about: 'A video, up to 2 minutes', icon: CircleDot, shared: true },
]

/** What to do about a post refused for its files, where the line beside Capture already says why. */
const WAY_OUT: Record<CannotAttach, string> = {
  'gh-too-old': 'Update gh, then post again.',
  'no-write-access': 'Remove the pictures and videos to post the text alone.',
}

/** How far the panel stands from the rail, and from the window's foot. */
const GAP = 8

/** A report that was posted, as the panel says it. */
export interface Posted {
  outcome: Ended & { state: 'posted' }
  title: string
  /** What went with it, in words: "a picture and a video"; none for a text alone. */
  attached: string | undefined
}

/** What a report's attachments are, in words: "2 pictures and a video"; none for none. */
export function attachedWords(attachments: readonly Attachment[]): string | undefined {
  const count = (kind: Attachment['kind'], one: string, many: string) => {
    const found = attachments.filter(attachment => attachment.kind === kind).length
    return found === 0 ? [] : [found === 1 ? one : `${found} ${many}`]
  }
  return [...count('picture', 'a picture', 'pictures'), ...count('video', 'a video', 'videos')].join(' and ') || undefined
}

export function ReportBugPanel({
  draft,
  onDraft,
  onCapture,
  onRemove,
  capturing,
  sharing,
  problem,
  account,
  seen,
  posting,
  failure,
  posted,
  onPost,
  onAnother,
  opener,
  onClose,
}: {
  draft: Draft
  onDraft: (change: Partial<Pick<Draft, 'title' | 'text'>>) => void
  onCapture: (kind: CaptureKind) => void
  onRemove: (attachment: Attachment) => void
  /** A picture is being taken: Capture waits. */
  capturing: boolean
  /** Whether this page may ask to share a screen: Screen and Record are off where it may not, saying why. */
  sharing: boolean
  /** Why the last capture gave nothing, in words for the person. */
  problem: string | undefined
  /** The account the report goes out as, and what this computer can do; undefined until it is read. */
  account: Account | undefined
  /** What the plugin adds to the report's text, as it is posted: where it was seen. */
  seen: string
  /** The report is being posted: nothing of it changes meanwhile. */
  posting: boolean
  /** Why the last Post made no issue. */
  failure: (Ended & { state: 'failed' }) | undefined
  /** The report was posted: the panel says as which issue, in place of the form. */
  posted: Posted | undefined
  onPost: () => void
  /** Start a report anew, after one was posted. */
  onAnother: () => void
  opener: RefObject<HTMLElement | null>
  onClose: () => void
}) {
  const host = useModuleHost()
  const panel = useRef<HTMLDivElement>(null)
  const title = useRef<HTMLInputElement>(null)
  const [left, setLeft] = useState(0)
  const [menuOpen, setMenuOpen] = useState(false)
  const [shown, setShown] = useState<Attachment | undefined>(undefined)

  // Beside the rail the press is on, not over it.
  useLayoutEffect(() => {
    const press = opener.current
    const rail = press?.closest('nav') ?? press
    setLeft((rail?.getBoundingClientRect().right ?? 0) + GAP)
  }, [opener])
  useEffect(() => title.current?.focus(), [])

  /** No file can go with the report: nothing is captured for a report that could not carry it. */
  const cannot = account?.cannotAttach
  const canPost = account?.login !== undefined && draft.title.trim() !== '' && !posting && !capturing

  const close = () => {
    onClose()
    opener.current?.focus()
  }
  const onKeyDown = (event: KeyboardEvent) => {
    // Esc closes the menu or the picture shown first, each by itself.
    if (event.key === 'Escape' && !menuOpen && shown === undefined && !event.defaultPrevented) close()
  }

  return createPortal(
    <div
      ref={panel}
      {...{ [OWN]: '' }}
      role="dialog"
      aria-label="Report a bug"
      data-overlay="panel"
      // On a phone the rail is in a sheet over the page: the panel stands over that sheet.
      className="fixed bottom-3 z-40 max-md:z-50 flex max-h-[calc(100vh-1.5rem)] w-104 max-w-[calc(100vw-5.5rem)] flex-col rounded-lg bg-card text-sm shadow-lg ring-1 ring-hairline"
      style={{ left }}
      onKeyDown={onKeyDown}
    >
      <div className="flex items-center gap-2 py-2 pr-2 pl-4">
        <Bug className="size-4 shrink-0" aria-hidden />
        <h2 className="font-semibold">Report a bug</h2>
        <span className="min-w-0 truncate text-muted-foreground">to {REPOSITORY}</span>
        <Button type="button" variant="ghost" size="icon-sm" aria-label="Close" className="ml-auto text-muted-foreground" onClick={close}>
          <X className="size-4" aria-hidden />
        </Button>
      </div>
      {posted ? (
        <div className="flex flex-col gap-2 px-4 pt-1 pb-4">
          <p role="status" className="flex items-center gap-2 font-medium">
            <span className="flex size-6 shrink-0 items-center justify-center rounded-full bg-success/15 text-success">
              <Check className="size-3.5" aria-hidden />
            </span>
            Posted as #{posted.outcome.number}
          </p>
          <p className="text-muted-foreground [overflow-wrap:anywhere]">
            {posted.title}
            {posted.attached !== undefined && posted.outcome.missing === undefined && `, with ${posted.attached}`}.
          </p>
          {posted.outcome.missing !== undefined && (
            <>
              {/* The issue is made, so it is not posted again: what did not go up is added on its page. */}
              <p role="alert" className="text-xs text-danger [overflow-wrap:anywhere]">
                Not everything was attached: {posted.outcome.missing}. Add what is missing on the issue’s page.
              </p>
              <Attached attachments={draft.attachments} onShow={setShown} />
            </>
          )}
          <div className="mt-1 flex items-center gap-2">
            <ButtonLink variant="secondary" size="sm" href={posted.outcome.url} target="_blank" rel="noreferrer">
              <ExternalLink className="size-3.5" aria-hidden />
              Open on GitHub
            </ButtonLink>
            <Button type="button" variant="secondary" size="sm" onClick={onAnother}>
              Report another bug
            </Button>
          </div>
        </div>
      ) : (
        <>
          <div className="flex min-h-0 flex-col gap-2 overflow-y-auto px-4 pt-1 pb-3">
            <Input ref={title} aria-label="Title" placeholder="Title" maxLength={TITLE_MAX} disabled={posting} value={draft.title} onChange={event => onDraft({ title: event.target.value })} />
            <Textarea aria-label="What is wrong" placeholder="What is wrong, and what did you expect?" className="min-h-28 resize-none" maxLength={TEXT_MAX} disabled={posting} value={draft.text} onChange={event => onDraft({ text: event.target.value })} />
            <Attached attachments={draft.attachments} onShow={setShown} onRemove={posting ? undefined : onRemove} />
            <div className="flex items-center gap-2">
              <DropdownMenu open={menuOpen} onOpenChange={setMenuOpen}>
                <DropdownMenuTrigger render={<Button type="button" variant="secondary" size="sm" loading={capturing} disabled={posting || cannot !== undefined} />}>
                  <Camera className="size-4" aria-hidden />
                  Capture
                  <ChevronDown className="size-3.5 text-muted-foreground" aria-hidden />
                </DropdownMenuTrigger>
                {/* Beside the panel, as the panel is beside the rail: over it, it would cover the text. */}
                <DropdownMenuContent {...{ [OWN]: '' }} anchor={panel} side="right" align="end" sideOffset={GAP} className="w-72">
                  {CAPTURES.map(({ kind, label, about, icon: Icon, shared }) => (
                    <DropdownMenuItem key={kind} disabled={shared && !sharing} onClick={() => onCapture(kind)}>
                      <Icon className={cn('mt-0.5 size-4 shrink-0', kind === 'record' ? 'text-danger' : 'text-muted-foreground')} aria-hidden />
                      <OptionLabel label={label} description={shared && !sharing ? NEEDS_SECURE : about} />
                    </DropdownMenuItem>
                  ))}
                </DropdownMenuContent>
              </DropdownMenu>
              {capturing ? (
                <span role="status" className="text-xs text-muted-foreground">
                  Taking the picture…
                </span>
              ) : cannot === 'gh-too-old' ? (
                <span className="text-xs text-muted-foreground">
                  The GitHub CLI (gh) on this computer is too old to attach a picture or a video: <UpdateGh /> first.
                </span>
              ) : cannot === 'no-write-access' ? (
                <span className="text-xs text-muted-foreground">
                  @{account?.login} cannot attach pictures or videos: GitHub requires write access to {REPOSITORY}.
                </span>
              ) : (
                draft.attachments.length === 0 && problem === undefined && <span className="text-xs text-muted-foreground">Optional: attach a picture or a video</span>
              )}
            </div>
            {problem !== undefined && (
              <p role="alert" className="text-xs text-danger">
                <CodeWords text={problem} />
              </p>
            )}
            {failure !== undefined && (
              <p role="alert" className="text-xs text-danger [overflow-wrap:anywhere]">
                {!failure.unsure && 'Posting failed. '}
                <CodeWords text={failure.cannot !== undefined && failure.cannot === cannot ? WAY_OUT[failure.cannot] : failure.error} />
                {failure.cannot === 'gh-too-old' && (
                  <>
                    {' '}
                    <UpdateGh words="How to update gh" />
                  </>
                )}
              </p>
            )}
            <p className="text-xs text-faint-foreground [overflow-wrap:anywhere]">Added to the text: {seen}</p>
          </div>
          <div className="flex items-center gap-2 border-t border-border py-3 pr-3 pl-4">
            <p className="min-w-0 flex-1 text-xs text-muted-foreground">
              {account === undefined ? null : account.login === undefined ? (
                <>
                  OpenAgent has no GitHub account to post as: add one in{' '}
                  <a href={host.settingsHref(ACCOUNTS_SETTINGS)} className="focus-ring rounded-sm text-foreground underline underline-offset-2" onClick={inPlace(() => host.openSettings(ACCOUNTS_SETTINGS))}>
                    Settings › Accounts
                  </a>
                  .
                </>
              ) : (
                <>
                  Posts publicly as <b className="font-medium text-foreground">@{account.login}</b>
                  {/* An agent's account: the text says who reported it, and the person sees that it will. */}
                  {account.reporter && reporterLine(account.reporter) !== undefined && ', naming you as the reporter'}
                </>
              )}
            </p>
            <Button type="button" loading={posting} disabled={!canPost && !posting} onClick={onPost}>
              <Send className="size-3.5" aria-hidden />
              {posting ? 'Posting…' : 'Post'}
            </Button>
          </div>
        </>
      )}
      <ImageViewer src={shown?.kind === 'picture' ? shown.url : undefined} onClose={() => setShown(undefined)} />
      <Dialog open={shown?.kind === 'video'} onOpenChange={open => !open && setShown(undefined)} title={`Recording, ${shown?.label ?? ''}`} wide>
        {shown?.kind === 'video' && <video src={shown.url} controls autoPlay className="max-h-[70vh] w-full rounded-md bg-black" />}
      </Dialog>
    </div>,
    document.body,
  )
}

/** What is attached to the report: a thumbnail each, which shows it large, and takes it out where it may be. */
function Attached({ attachments, onShow, onRemove }: { attachments: readonly Attachment[]; onShow: (attachment: Attachment) => void; onRemove?: ((attachment: Attachment) => void) | undefined }) {
  if (attachments.length === 0) return null
  return (
    <ul aria-label="Attached" className="flex flex-wrap gap-2">
      {attachments.map((attachment, index) => (
        <li key={attachment.id} className="relative h-19 w-30 overflow-hidden rounded-md bg-muted ring-1 ring-hairline ring-inset">
          <button type="button" aria-label={`Show ${attachment.kind} ${index + 1}, ${attachment.label}`} className="focus-ring relative block size-full" onClick={() => onShow(attachment)}>
            {attachment.kind === 'picture' ? (
              <img src={attachment.url} alt="" className="size-full object-cover" />
            ) : (
              <>
                {/* Its first frame, and that it plays. */}
                <video src={attachment.url} muted preload="metadata" className="size-full object-cover" />
                <span className="report-bug-chip absolute top-1/2 left-1/2 flex size-7 -translate-x-1/2 -translate-y-1/2 items-center justify-center rounded-full">
                  <Play className="size-3.5 fill-current" aria-hidden />
                </span>
              </>
            )}
          </button>
          <span className="report-bug-chip pointer-events-none absolute bottom-1 left-1 flex items-center gap-1 rounded-sm px-1.5 text-xs font-medium tabular-nums">
            {attachment.kind === 'picture' ? <ImageIcon className="size-3" aria-hidden /> : <Video className="size-3" aria-hidden />}
            {attachment.label}
          </span>
          {onRemove && (
            <button type="button" aria-label={`Remove ${attachment.kind} ${index + 1}, ${attachment.label}`} className="report-bug-chip focus-ring absolute top-1 right-1 flex size-5 items-center justify-center rounded-full" onClick={() => onRemove(attachment)}>
              <X className="size-3" aria-hidden />
            </button>
          )}
        </li>
      ))}
    </ul>
  )
}

/** Where GitHub says how `gh` is updated, on a tab of its own. */
function UpdateGh({ words = 'update it' }: { words?: string }) {
  return (
    <a href={GH_UPDATE_URL} target="_blank" rel="noreferrer" className="focus-ring rounded-sm text-foreground underline underline-offset-2">
      {words}
    </a>
  )
}
