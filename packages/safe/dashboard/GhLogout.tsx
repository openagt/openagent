import { useRef } from 'react'
import { ConfirmDialog, InlineMarkdown, useModuleHost, type UiActionAt, type UiActionResult } from '@openagt/ui/module'
import { GH_LOGOUT, ghLoginOf } from '../src/warning.js'
import { server } from './calls.js'

/** "Log out" on the warning that the person's `gh` is signed in: asked first, naming the account, then `gh auth logout` for it. */
export const ghLogoutAction: UiActionAt<'attention.fix'> = {
  place: 'attention.fix',
  id: GH_LOGOUT,
  label: 'Log out',
  Dialog: ({ on, onDone }) => <GhLogoutDialog login={ghLoginOf(on.item)} onDone={onDone} />,
}

function GhLogoutDialog({ login, onDone }: { login: string | undefined; onDone: (result?: UiActionResult) => void }) {
  const host = useModuleHost()
  // The dialog closes once, on a cancel or after the logout: told which.
  const done = useRef(false)
  if (login === undefined) return null
  return (
    <ConfirmDialog
      open
      onOpenChange={open => !open && onDone(done.current ? { ok: true, said: `@${login} is logged out.` } : undefined)}
      title={`Log out @${login}?`}
      body={<InlineMarkdown text={`\`gh\` on this computer is logged out of @${login}: your agents, and you in a terminal, can no longer use that account through \`gh\`. You can log in again with \`gh auth login\`.`} />}
      confirmLabel="Log out"
      confirmBusyLabel="Logging out…"
      onConfirm={async () => {
        const pressed = await server(host).ghLogout({ login })
        if (!pressed.ok) throw new Error(pressed.error)
        done.current = true
      }}
    />
  )
}
