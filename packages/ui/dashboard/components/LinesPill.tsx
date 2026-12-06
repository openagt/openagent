// The lines a change added and removed as Claude Code on the web marks them beside a file it
// names in a line: one small pill, the added half green and the removed half red.
export function LinesPill({ added, removed }: { added: number; removed: number }) {
  return (
    <span className="flex h-4 shrink-0 items-center overflow-hidden rounded-sm text-xs font-medium">
      <span className="bg-success/20 px-1 text-success" aria-hidden>
        +{added}
      </span>
      <span className="bg-danger/20 px-1 text-danger" aria-hidden>
        −{removed}
      </span>
      <span className="sr-only">
        {added} added, {removed} removed
      </span>
    </span>
  )
}
