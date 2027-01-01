import { useEffect, useMemo, useRef, useState, type ComponentType } from 'react'
import type { WorksIn } from '@openagt/sessions/folder'
import type { SessionOptions } from '../../src/session-options.js'
import { useViewsAt, type ViewPlaces } from '@openagt/ui/module'
import { ModuleSlot, SESSIONS_ID } from '@openagt/ui/module/sessions'
import type { UiComposerControlProps, UiComposerIn, UiControlSaid } from './places.js'

// The controls of a message box, which the modules draw (`composer.control`).

/** The box a message box's controls are drawn for: which box, the options picked there, and how they change. */
export interface ControlBox {
  in: UiComposerIn
  /** The project the box is in: {@link SESSIONS_ID} for a session with no project; none in a profile's editor. */
  projectId?: string | undefined
  sessionId?: string | undefined
  codingAccount?: string | undefined
  options: SessionOptions
  /** What holds where `options` says nothing: the profile's the session is on, Default's in a profile's editor. Undefined until read. */
  defaults: SessionOptions | undefined
  /** In a session's box: its options as its record keeps them, which the next message can add to. */
  recorded?: SessionOptions | undefined
  onChange: (options: SessionOptions) => void
  /** In the launcher: where the session would work, once read; none where it is not known. */
  worksIn?: WorksIn | undefined
  busy: boolean
  /** In the launcher: move it to another project, or none, taking what is typed along. */
  pickProject?: ((projectId: string | undefined) => void) | undefined
  /** In a session with no project: the projects it has a copy of, by id, which its menu button says as a project's session says its project. */
  under?: readonly string[] | undefined
}

/** What every control of a box says of its pick, by the control, for the menu button and its hover. */
export type ControlsSaid = Readonly<Record<string, UiControlSaid>>

/**
 * The controls at `at` of the box, each in its module's slot: the ones on where the box is. What
 * each says is handed to `onSaid`, by the control, so the menu button can say it with its menu shut.
 */
export function ComposerControls({ at, box, onSaid }: { at: ViewPlaces['composer.control']['entry']['at']; box: ControlBox; onSaid?: ((key: string, said: UiControlSaid | undefined) => void) | undefined }) {
  const views = useViewsAt('composer.control', box.projectId).filter(view => view.at === at)
  const projectId = box.projectId === SESSIONS_ID ? undefined : box.projectId
  return (
    <>
      {views.map(view => {
        const key = `${view.package}/${view.id}`
        const props: UiComposerControlProps = {
          in: box.in,
          ...(projectId !== undefined ? { projectId } : {}),
          ...(box.sessionId !== undefined ? { sessionId: box.sessionId } : {}),
          ...(box.codingAccount !== undefined ? { codingAccount: box.codingAccount } : {}),
          options: box.options,
          ...(box.defaults !== undefined ? { defaults: box.defaults } : {}),
          ...(box.recorded !== undefined ? { recorded: box.recorded } : {}),
          onChange: box.onChange,
          ...(box.worksIn ? { worksIn: box.worksIn } : {}),
          busy: box.busy,
          ...(box.pickProject ? { pickProject: box.pickProject } : {}),
          say: said => onSaid?.(key, said),
        }
        return (
          <ModuleSlot key={key} package={view.package} label="message box control">
            <ControlView View={view.View} props={props} onGone={() => onSaid?.(key, undefined)} />
          </ModuleSlot>
        )
      })}
    </>
  )
}

/** One control, which takes back what it said when it goes. */
function ControlView({ View, props, onGone }: { View: ComponentType<UiComposerControlProps>; props: UiComposerControlProps; onGone: () => void }) {
  const gone = useRef(onGone)
  gone.current = onGone
  useEffect(() => () => gone.current(), [])
  return <View {...props} />
}

/** Whether two controls' entries for the menu button say the same: a control says them again at each of its renders. */
function sameEntries(a: UiControlSaid['short'], b: UiControlSaid['short']): boolean {
  if (a === undefined || b === undefined) return a === b
  return a.length === b.length && a.every((entry, i) => entry.words === b[i]!.words && entry.logo === b[i]!.logo && entry.icon === b[i]!.icon && entry.share === b[i]!.share)
}

/** What the controls of a box said, kept by the control, and how a control says it: for the menu button, its hover and its gear's colour. */
export function useControlsSaid(resetKey: unknown): { said: ControlsSaid; onSaid: (key: string, said: UiControlSaid | undefined) => void } {
  const [said, setSaid] = useState<ControlsSaid>({})
  useEffect(() => setSaid({}), [resetKey])
  const onSaid = useMemo(
    () => (key: string, next: UiControlSaid | undefined) =>
      setSaid(was => {
        const before = was[key]
        if (next === undefined ? before === undefined : before !== undefined && before.words === next.words && before.warn === next.warn && sameEntries(before.short, next.short)) return was
        const { [key]: _gone, ...rest } = was
        return next === undefined ? rest : { ...rest, [key]: next }
      }),
    [],
  )
  return { said, onSaid }
}
