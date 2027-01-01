import { SettingsRowShapes, SettingsSection, Slot, ToggleRow, useAction, usePolled, useModuleHost } from '@openagt/ui/module'
import { server } from './reads.js'

// Settings › Coding agent: whether each run is named by a small model as it starts. Which coding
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
            label="Name each run"
            description="A small model names each run in a few words, for about a thirtieth of a cent. Off, a run is listed by what you asked for."
            checked={on ?? true}
            onChange={next =>
              saving.run(async () => {
                await server(host).setNaming({ on: next })
                await naming.reload()
              }, 'Could not save that.')
            }
          />
        )}
      </Slot>
      {saving.error && (
        <p role="alert" className="text-xs text-danger">
          {saving.error}
        </p>
      )}
    </SettingsSection>
  )
}
