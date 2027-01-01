import { CodeWords, SettingsRowShapes, SettingsSection, Slot, ToggleRow, useAction, usePolled, useModuleHost } from '@openagt/ui/module'
import { server } from './reads.js'

// Settings › Coding agent: whether each session is named by a small model as it starts. Which coding
// agent and model a session is on is its profile's (Settings › Agent profiles).

export function AgentSettings() {
  const host = useModuleHost()
  const naming = usePolled<boolean | undefined>(() => server(host).naming({}), undefined, 60_000, [], { remember: 'sessions:naming' })
  const saving = useAction()
  return (
    <SettingsSection>
      {/* Drawn once it is read: on before that, it told a person who had turned it off that it is on. */}
      <Slot of={naming} shape={<SettingsRowShapes rows={1} />}>
        {on => (
          <ToggleRow
            label="Name each session"
            description="A small model gives each session a short name, for about $0.0003. When off, sessions are listed by their first message."
            checked={on ?? true}
            onChange={next =>
              saving.run(async () => {
                await server(host).setNaming({ on: next })
                await naming.reload()
              }, 'Could not save the change.')
            }
          />
        )}
      </Slot>
      {saving.error && (
        <p role="alert" className="text-xs text-danger">
          <CodeWords text={saving.error} />
        </p>
      )}
    </SettingsSection>
  )
}
