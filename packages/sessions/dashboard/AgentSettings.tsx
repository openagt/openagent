import { SettingsSection, ToggleRow, useAction, usePolled, useModuleHost } from '@openagt/ui/module'
import { server } from './reads.js'

// Settings › Coding agent: whether each run is named by a small model as it starts. Which coding
// agent and model a session is on is its profile's (Settings › Agent profiles).

export function AgentSettings() {
  const host = useModuleHost()
  const { value: naming, reload } = usePolled<boolean | undefined>(() => server(host).naming({}), undefined, 60_000, [], { remember: 'sessions:naming' })
  const saving = useAction()
  return (
    <SettingsSection>
      <ToggleRow
        label="Name each session"
        description="A small model gives each session a short name, for about $0.0003. When off, sessions are listed by their first message."
        checked={naming ?? true}
        onChange={next =>
          saving.run(async () => {
            await server(host).setNaming({ on: next })
            await reload()
          }, 'Could not save the change.')
        }
      />
      {saving.error && (
        <p role="alert" className="text-xs text-danger">
          {saving.error}
        </p>
      )}
    </SettingsSection>
  )
}
