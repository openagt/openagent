import { useRef } from 'react'
import { ConfirmDialog, InlineMarkdown, useModuleHost, type UiActionAt, type UiActionResult } from '@openagt/ui/module'
import { GH_SIGN_OUT, ghLoginOf } from '../src/warning.js'
import { server } from './calls.js'

/** "Sign out" on the warning that the person's `gh` is signed in: asked first, naming the account, then `gh auth logout` for it. */
export const ghSignOutAction: UiActionAt<'attention.fix'> = {
  place: 'attention.fix',
  id: GH_SIGN_OUT,
  label: 'Sign out',
  Dialog: ({ on, onDone }) => <GhSignOutDialog login={ghLoginOf(on.item)} onDone={onDone} />,
}

function GhSignOutDialog({ login, onDone }: { login: string | undefined; onDone: (result?: UiActionResult) => void }) {
  const host = useModuleHost()
  // The dialog closes once, on a cancel or after the logout: told which.
  const done = useRef(false)
  if (login === undefined) return null
  return (
    <ConfirmDialog
      open
      onOpenChange={open => !open && onDone(done.current ? { ok: true, said: `@${login} is signed out.` } : undefined)}
      title={`Sign out @${login}?`}
      body={<InlineMarkdown text={`Your agents and you can then no longer use @${login} through \`gh\` on this computer. To sign in again, run \`gh auth login\`.`} />}
      confirmLabel="Sign out"
      confirmBusyLabel="Signing out…"
      onConfirm={async () => {
        const pressed = await server(host).ghSignOut({ login })
        if (!pressed.ok) throw new Error(pressed.error)
        done.current = true
      }}
    />
  )
}
