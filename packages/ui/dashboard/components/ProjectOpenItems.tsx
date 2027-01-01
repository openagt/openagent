import { Code, FolderOpen } from 'lucide-react'
import { sendOpenInApp } from '../rpc/projects.js'
import { useAction } from '../lib/use-action.js'
import { PreferredEditorItems } from './PreferredEditorItems.js'
import { DropdownMenuItem, DropdownMenuSeparator, DropdownMenuSub, DropdownMenuSubContent, DropdownMenuSubTrigger } from './ui/dropdown-menu.js'

/**
 * The project's folder and its editor, the first items of the project's menu (the project's name at
 * the head of the sidebar's column), above what the modules offer there. The editor keeps its
 * preferred-editor submenu, as a session's menu has it (AgentActionsMenu).
 */
export function ProjectOpenItems({ projectId }: { projectId: string }) {
  const { busy, error, run } = useAction(projectId)
  const open = (target: 'files' | 'editor') => void run(() => sendOpenInApp(projectId, target), 'Could not open the project.')
  return (
    <>
      <DropdownMenuItem disabled={busy} onClick={() => open('files')}>
        <FolderOpen className="h-3.5 w-3.5 shrink-0" /> Open folder
      </DropdownMenuItem>
      <DropdownMenuSub>
        <DropdownMenuSubTrigger disabled={busy}>
          <Code className="h-3.5 w-3.5 shrink-0" /> Open in editor
        </DropdownMenuSubTrigger>
        <DropdownMenuSubContent className="min-w-[15rem]">
          <DropdownMenuItem disabled={busy} onClick={() => open('editor')}>
            <Code className="h-3.5 w-3.5 shrink-0" /> Open in your editor
          </DropdownMenuItem>
          <DropdownMenuSeparator />
          <PreferredEditorItems busy={busy} />
        </DropdownMenuSubContent>
      </DropdownMenuSub>
      {error && <p role="alert" className="px-2 py-1.5 text-xs text-danger">{error}</p>}
    </>
  )
}
