import { GitMerge } from 'lucide-react'
import type { WorksIn } from '@openagt/hooks'
import type { UiProject } from '@openagt/hooks/ui'
import type { PublishPick } from '../../src/client.js'
import { pickIn } from '../../src/client.js'
import { useMountedModules } from '../lib/use-modules.js'
import { onIn } from './Places.js'
import { SetupRow } from './SessionSetup.js'
import { Segmented } from '@openagt/util-ui-elements'

/** A level of the menu: its pick, and what the menu says of it. */
export interface AutoLevel {
  id: PublishPick
  label: string
  description?: string | undefined
}

/** The menu's first line, the shell's own: no level, so nothing is added to the message. */
const OFF: AutoLevel = { id: 'nothing', label: 'Off', description: 'Adds nothing to your message. The agent decides, and usually commits.' }

/**
 * Off's place where the project's own folder is offered (#2963): no level either, and the session works on the
 * person's files as they are, as a coding agent started there by hand does. Every level after it takes a branch.
 */
const FOLDER: AutoLevel = { id: 'folder', label: 'Project’s folder', description: 'It works on your files as they are, on the branch you have out, and commits nothing. The picks after this one work on a branch of their own.' }

/**
 * The levels the menu offers in the project `projectId` (`project`, as a place is given it; none
 * for a session with no project, or one not read yet), in order: Off, then each module's
 * (`composer.auto`) where it says it is offered. A session with no project is offered every level:
 * it publishes its copies of repos, wherever each is; and so is a profile (no `projectId`), which is
 * for any project.
 */
export function useAutoLevels(projectId?: string, project?: UiProject): AutoLevel[] {
  const options = useMountedModules().options['composer.auto']
  const modules = options.filter(option => onIn(option, projectId) && (option.offered?.(project) ?? true)).map((option): AutoLevel => ({ id: option.id as PublishPick, label: option.label, description: option.description }))
  return [OFF, ...modules]
}

/** The pick in force among `levels` for a run that works in `place`: the one picked, else Commit, else the furthest offered short of the picked one ({@link pickIn}). */
export function autoPickIn(picked: PublishPick | undefined, levels: readonly AutoLevel[], place?: WorksIn): PublishPick {
  return pickIn(picked, levels.map(level => level.id), place)
}

/** The levels where the project's own folder is offered, in a project's launcher on this computer: the folder in Off's place. */
export function levelsWithFolder(levels: readonly AutoLevel[]): AutoLevel[] {
  return levels.map(level => (level.id === 'nothing' ? FOLDER : level))
}

/** The levels of a session that works in the project's own folder: the folder alone, every other taking a branch it does not have. */
export const IN_FOLDER: readonly AutoLevel[] = [FOLDER]

/** The level in the words the menu button's hover says: "Off" alone would not say what is off. */
export function autoSaid(publish: PublishPick, levels: readonly AutoLevel[]): string {
  return publish === 'nothing' ? 'Auto off' : (levels.find(level => level.id === publish)?.label ?? publish)
}

// The "When it finishes" row of the box's menu, under the session's own lines: how far the agent
// publishes its work when it finishes (the Auto level), every level in view, one press each, what
// each does on its hover. The menu button's hover says the pick with the menu shut. Where the
// project's own folder is offered, it is the first pick (#2963). With no project, one level holds
// for every copy of a repo the session has.
export function AutoMenu({
  publish,
  levels,
  onPublish,
  note,
}: {
  /** The publish pick in force. */
  publish: PublishPick
  /** The levels the project is offered ({@link useAutoLevels}). */
  levels: readonly AutoLevel[]
  onPublish: (pick: PublishPick) => void
  /** Why the project's folder is not offered, where something takes a branch of its own: said under the row. */
  note?: string | undefined
}) {
  return (
    <SetupRow icon={<GitMerge aria-hidden />} label="When it finishes" {...(note !== undefined ? { note } : {})}>
      <Segmented size="sm" label="When it finishes" value={publish} options={levels.map(level => ({ value: level.id, label: level.label, description: level.description }))} onChange={onPublish} />
    </SetupRow>
  )
}
