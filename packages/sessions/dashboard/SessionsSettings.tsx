import { CodeWords, SettingsRowShapes, SettingsSection, Slot, ToggleRow, updatePreferences, useAction, usePolled, useModuleHost, usePreferences } from '@openagt/ui/module'
import { server } from './reads.js'

// Settings › Sessions: whether each session is named by a small model as it starts, and what its chat
// shows: the agent's thoughts, and the steps of a finished turn. Which agent provider and model a session
// is on is its profile's (Settings › Agent profiles).

export function SessionsSettings() {
  const host = useModuleHost()
  const naming = usePolled<boolean | undefined>(() => server(host).naming({}), undefined, 60_000, [], { remember: 'sessions:naming' })
  const saving = useAction()
  const preferences = usePreferences()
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
      <ToggleRow
        label="Show what the agent thought"
        description="Listed between its steps, when you open them"
        checked={preferences.showThinking ?? true}
        onChange={next => updatePreferences({ showThinking: next })}
      />
      <ToggleRow
        label="Keep finished turns open"
        description="When off, a finished turn shows only how long it took and its answer. Click it to see every step."
        checked={preferences.turnsOpen ?? false}
        onChange={next => updatePreferences({ turnsOpen: next })}
      />
    </SettingsSection>
  )
}
