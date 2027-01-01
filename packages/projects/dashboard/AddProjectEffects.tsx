// What adding a project does to the folder, said before the person adds it: in the dialog "Add
// your first project" opens, under where a project starts from.
export function AddProjectEffects() {
  const code = 'rounded-sm bg-muted px-1 font-mono'
  return (
    <div className="space-y-1 text-xs text-muted-foreground">
      <p>Adding a project leaves your files and your branch as they are, and pushes nothing.</p>
      <ul className="list-disc space-y-0.5 pl-4">
        <li>Each session works in its own copy of the repo, on its own branch, unless you choose otherwise.</li>
        <li>
          OpenAgent keeps its files in hidden folders that git ignores, such as <code className={code}>.openagent</code> and{' '}
          <code className={code}>.branches</code>.
        </li>
        <li>
          Session logs are kept outside the project, in <code className={code}>~/.openagent</code>.
        </li>
        <li>A folder without git becomes a repo, and a repo without commits gets an empty first commit.</li>
      </ul>
    </div>
  )
}
