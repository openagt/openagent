import { useEffect, useRef, useState, type ReactNode } from 'react'
import { FolderOpen, Code, Check, ExternalLink, Link, Pencil, Pin, PinOff, RotateCw, Square, Trash2, Copy } from 'lucide-react'
import { CodeWords,
  cn,
  ConfirmDialog,
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuSub,
  DropdownMenuSubContent,
  DropdownMenuSubTrigger,
  Skeleton,
  useAction,
  useModuleHost,
  useOpenAgentDown,
  useSkeleton,
} from '@openagt/ui/module'
import { PreferredEditorItems, SESSIONS_ID, useMenuActions } from '@openagt/ui/module/sessions'
import type { SessionInfo } from '../../src/in-dashboard/log/facts.js'
import { usePin } from './pinned-sessions.js'
import { RenameSession } from './RenameSession.js'
import { describeAgentProviderSessionLink } from './agent-provider-session-link.js'
import { projectSessions } from './server.js'
import { useSessionMenuFacts } from './session-menu-facts.js'
import { useStop } from './use-stop.js'

/** Which session a menu is of, and what it says of it. */
export interface SessionMenuOf {
  projectId: string
  sessionId: string
  /** The session works: its menu offers Stop, and no delete. */
  live: boolean
  /** The session's name, as its rename starts from it and the question before a delete says it. */
  name: string
  /** Its agent session: its id, and its link when it has one. */
  session: SessionInfo | null
  /** The command that picks the session's agent session back up in a terminal, as its agent provider says it (#1195); none where it has none. */
  resumeCommand?: string | undefined
  /** An ended session that kept a copy of its own (#737): the menu opens that folder. Undefined where it could not be read: the menu then promises neither folder. */
  ownFolder: boolean | undefined
  /** It works in the project's own folder: it has no branch of its own, and what it changed there stays the person's. */
  inFolder?: boolean | undefined
  /** Told once the session is deleted; absent, no delete is offered. */
  onDeleted?: (() => void) | undefined
  /** Given when what the menu says of the session could not be read: it says so, and this reads it again. */
  onRetry?: (() => void) | undefined
}

/**
 * A session's menu, the same wherever it opens: its name in its page's top bar (SessionActionsMenu),
 * its row in the sidebar (SessionRowMenu). Its pin, its rename, the link to its page, its folder, its editor, its
 * session link, the command that resumes it, the modules' items (git-branches' Remove session's folder, the git
 * host's Open on the host), and Stop, Delete. `overlay` is drawn beside the menu, not in it: the
 * dialogs its items open stay once the menu is shut.
 *
 * The handoff's Push / Open PR are not here: they move the work forward, and sit in the bar above
 * the message box. The editor keeps its preferred-editor submenu; Rename and Delete open their dialogs
 * (a menu item cannot also be the dialog's trigger, so each dialog is controlled).
 */
export function useSessionMenu({ projectId, sessionId, live, name, session, resumeCommand, ownFolder, inFolder = false, onDeleted, onRetry }: SessionMenuOf, open: boolean): { items: ReactNode; overlay: ReactNode } {
  const agentProviderSessionLink = describeAgentProviderSessionLink(session)

  // Whether this session still has a copy of its own. A live agent is working in one; a finished
  // session only keeps one while its work has not reached the remote (#737/E5), since that is what
  // teardown waits for before reclaiming it. Without this the folder item promised the session's
  // folder and silently opened the project root instead, because the server part's `open` falls back
  // there once the copy is gone.
  const hasOwnFolder = live || ownFolder
  const folderGone = hasOwnFolder === false ? 'This session has no folder of its own' : undefined

  // Flash a confirmation for a beat, the same feedback the CopyButton gives, since a click that
  // only fills the clipboard has nothing else to show for itself.
  const [copied, setCopied] = useState<'link' | 'resume' | null>(null)
  const copiedTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined)
  useEffect(() => () => clearTimeout(copiedTimer.current), [])
  const copy = (what: 'link' | 'resume', text: string) => {
    void navigator.clipboard?.writeText(text).then(() => {
      setCopied(what)
      clearTimeout(copiedTimer.current)
      copiedTimer.current = setTimeout(() => setCopied(null), 1500)
    })
  }
  const host = useModuleHost()
  const pin = usePin(sessionId)
  // Per session, as in the composer: the page keeps this menu from one session to the next, and an answer is the session's it was pressed in.
  const { busy, error, run } = useAction(sessionId)

  // The message box's Stop and this one are one press (`use-stop.ts`).
  const { stopping, error: stopError, stop: stopSession } = useStop(projectId, sessionId, live)
  const failed = error ?? stopError
  // OpenAgent is not answering: Stop cannot reach the agent, here as in the composer.
  const down = useOpenAgentDown()

  // The session the question is of: with another one shown (the browser's Back pressed over it), a yes would delete that one.
  const [confirmDelete, setConfirmDelete] = useState<string | null>(null)
  // The session being renamed, for the same reason.
  const [renaming, setRenaming] = useState<string | null>(null)

  const openApp = (target: 'files' | 'editor') => run(() => projectSessions.open(projectId, { sessionId, target }), 'Could not open the folder.')

  const deletable = !!onDeleted && !live
  // What the modules offer in the session's menu (`chat.menu`), asked again as it opens.
  const offered = useMenuActions('chat.menu', { projectId, sessionId }, projectId, open)

  const items = (
    <>
      <DropdownMenuItem disabled={!pin.toggle} onClick={pin.toggle}>
        {pin.pinned ? <PinOff className="h-3.5 w-3.5 shrink-0" /> : <Pin className="h-3.5 w-3.5 shrink-0" />} {pin.pinned ? 'Unpin' : 'Pin'}
      </DropdownMenuItem>
      <DropdownMenuItem onClick={() => setRenaming(sessionId)}>
        <Pencil className="h-3.5 w-3.5 shrink-0" /> Rename…
      </DropdownMenuItem>
      {/* The address of its page. Stays open on click so the confirmation is visible. */}
      <DropdownMenuItem closeOnClick={false} onClick={() => copy('link', new URL(host.sessionHref(projectId, sessionId), window.location.origin).href)}>
        {copied === 'link' ? <Check className="h-3.5 w-3.5 shrink-0 text-success" /> : <Link className="h-3.5 w-3.5 shrink-0" />} {copied === 'link' ? 'Copied' : 'Copy link'}
      </DropdownMenuItem>
      {/* Named for what it actually opens (#1195): once a session's copy is gone this
          resolves to the project root, and calling that "the session's folder" was a lie the
          user could not see. */}
      <DropdownMenuItem
        disabled={busy}
        onClick={() => void openApp('files')}
        title={folderGone}
      >
        <FolderOpen className="h-3.5 w-3.5 shrink-0" />{' '}
        {hasOwnFolder === undefined ? 'Open folder' : hasOwnFolder ? "Open session's folder" : 'Open project folder'}
      </DropdownMenuItem>
      <DropdownMenuSub>
        <DropdownMenuSubTrigger disabled={busy}>
          <Code className="h-3.5 w-3.5 shrink-0" /> Open in editor
        </DropdownMenuSubTrigger>
        <DropdownMenuSubContent className="min-w-[15rem]">
          <DropdownMenuItem
            disabled={busy}
            onClick={() => void openApp('editor')}
            title={folderGone}
          >
            <Code className="h-3.5 w-3.5 shrink-0" /> {hasOwnFolder === undefined ? 'Open its folder' : hasOwnFolder ? "Open this session's folder" : 'Open the project'}
          </DropdownMenuItem>
          <DropdownMenuSeparator />
          <PreferredEditorItems busy={busy} />
        </DropdownMenuSubContent>
      </DropdownMenuSub>
      {agentProviderSessionLink && (
        <DropdownMenuItem render={<a href={agentProviderSessionLink.href} target="_blank" rel="noreferrer" />}>
          <ExternalLink className="h-3.5 w-3.5 shrink-0" /> {agentProviderSessionLink.label.replace(' ↗', '')}
        </DropdownMenuItem>
      )}
      {/* The agent's session id (#1195), shown because it is the only handle on the
          conversation once you leave the dashboard, and clickable because on its own an id is
          not actionable: the click copies the command that reopens it in a terminal. Stays
          open on click so the confirmation is visible. */}
      {resumeCommand && session?.agentProviderSessionId && (
        <DropdownMenuItem closeOnClick={false} onClick={() => copy('resume', resumeCommand)} title={resumeCommand}>
          {copied === 'resume' ? (
            <Check className="h-3.5 w-3.5 shrink-0 text-success" />
          ) : (
            <Copy className="h-3.5 w-3.5 shrink-0" />
          )}
          <span className="flex-1">
            {copied === 'resume' ? 'Copied' : 'Copy resume command'}
          </span>
          <span className="ml-auto pl-3 font-mono text-xs text-muted-foreground">
            {session.agentProviderSessionId.slice(0, 8)}
          </span>
        </DropdownMenuItem>
      )}

      {onRetry && (
        <DropdownMenuItem closeOnClick={false} onClick={onRetry} title="The session link and the resume command">
          <RotateCw className="h-3.5 w-3.5 shrink-0" /> Could not read the rest. Try again
        </DropdownMenuItem>
      )}

      {offered.items}

      {/* A rule only above something: a menu with nothing to stop or delete ends on its last item. */}
      {(live || deletable) && <DropdownMenuSeparator />}

      {live && (
        <DropdownMenuItem disabled={stopping || down} onClick={stopSession}>
          <Square className="h-3 w-3 shrink-0 fill-current" /> {stopping ? 'Stopping…' : 'Stop agent'}
        </DropdownMenuItem>
      )}

      {deletable && (
        <DropdownMenuItem onClick={() => setConfirmDelete(sessionId)} className="text-danger">
          <Trash2 className="h-3.5 w-3.5 shrink-0" /> Delete session…
        </DropdownMenuItem>
      )}

      {failed && <p role="alert" className="px-2 py-1.5 text-xs text-danger"><CodeWords text={failed} /></p>}
    </>
  )
  const overlay = (
    <>
      {offered.overlay}
      {renaming === sessionId && <RenameSession projectId={projectId} sessionId={sessionId} name={name} onDone={() => setRenaming(null)} />}
      {onDeleted && (
        <ConfirmDialog
          open={confirmDelete === sessionId}
          onOpenChange={open => setConfirmDelete(open ? sessionId : null)}
          title="Delete this session?"
          body={
            <>
              This deletes <span className="font-medium text-foreground">{name}</span>
              {inFolder
                ? ' forever. Its changes in the project’s folder stay.'
                : projectId === SESSIONS_ID
                  ? ' and its folder forever: work that was not pushed is lost.'
                  : ' and its uncommitted changes forever. Its commits and pull requests stay.'}{' '}
              Anything it left running on this computer is stopped.
            </>
          }
          confirmLabel="Delete"
          confirmBusyLabel="Deleting…"
          fallbackError="Could not delete the session."
          onConfirm={() => projectSessions.remove(projectId, { sessionId })}
          onSuccess={onDeleted}
        />
      )}
    </>
  )
  return { items, overlay }
}

/**
 * Where a row's menu opens: by its ⋯, their right edges on one line, so it stays over the sidebar and clear
 * of the page (as claude.ai's), and a menu wider than the room left of the ⋯ moves right only as far as the
 * window's edge asks, never to the ⋯'s other side; or from the pointer on, for a right-click. A box as it was at the press,
 * since the list may move under the open menu.
 */
/** Below the ⋯, or above it with no room there; along it, moved rather than turned to start at the ⋯. */
const BY_THE_DOTS = { side: 'flip', align: 'shift', fallbackAxisSide: 'none' } as const

export interface MenuAt {
  box: DOMRect
  align: 'start' | 'end'
}

/**
 * The menu of a session's row in the sidebar: one for the whole list, opened for the row pressed, as
 * a list of a hundred rows would otherwise hold a hundred. Mounted for a row from its first opening on,
 * so a dialog it opened, and what a press was refused for, outlive it.
 */
export function SessionRowMenu({
  at,
  open,
  opened,
  onOpenChange,
  returnTo,
  ...of
}: Omit<SessionMenuOf, 'session' | 'resumeCommand' | 'ownFolder'> & {
  at: MenuAt
  open: boolean
  /** How many times a row's menu was opened: what it says is read anew at each. */
  opened: number
  onOpenChange: (open: boolean) => void
  /** What takes the keyboard once the menu shuts, but for an item that opened a dialog: the row's ⋯, wherever the row is by then. */
  returnTo: () => HTMLElement | null
}) {
  const read = useSessionMenuFacts(of.projectId, of.sessionId, of.live, opened)
  const facts = read.state === 'read' ? read.facts : null
  const menu = useSessionMenu(
    {
      ...of,
      session: facts?.session ?? null,
      resumeCommand: facts?.resumeCommand,
      ownFolder: read.state === 'read' ? facts?.ownFolder === true : undefined,
      ...(read.state === 'failed' ? { onRetry: read.retry } : {}),
    },
    open,
  )
  // Every item waits for what is read of the session, so none moves under a press on its way.
  const waiting = useSkeleton(read.state === 'reading')
  return (
    <>
      <DropdownMenu open={open} onOpenChange={onOpenChange}>
        <DropdownMenuContent aria-label={`${of.name}, session actions`} align={at.align} {...(at.align === 'end' ? { collisionAvoidance: BY_THE_DOTS } : {})} sideOffset={4} anchor={{ getBoundingClientRect: () => at.box }} finalFocus={() => (inDialog() ? false : returnTo())} className="min-w-[14rem]">
          {waiting ? <ItemShapes /> : menu.items}
        </DropdownMenuContent>
      </DropdownMenu>
      {menu.overlay}
    </>
  )
}

/** Whether a dialog has the keyboard: an item of the menu opened it, and the menu, gone a moment later, leaves it there. */
const inDialog = (): boolean => document.activeElement?.closest('[data-overlay="dialog"], [data-overlay="question"]') != null

/** A menu's items while they are read, in their own height: about as many as a session's menu has, so it opens on the side it stays on. */
function ItemShapes() {
  return ['w-10', 'w-20', 'w-32', 'w-24', 'w-36', 'w-28'].map(width => (
    <div key={width} className="flex items-center gap-2 px-2 md:h-7 max-md:h-11">
      <Skeleton className="size-3.5 shrink-0 rounded-sm" />
      <Skeleton className={cn('h-3', width)} />
    </div>
  ))
}
