// The stop line on the usage card (`usage.line`): where automations stop on every account of this
// computer, one line, read every 10 seconds and drawn on the card's bars, whose handle saves a new
// one. The card says under it why a save failed.
import { useModuleHost, usePolled, type UiUsageLineProps } from '@openagt/ui/module'
import { readLine, saveLine } from './line.js'

export function StopLine({ Bar }: UiUsageLineProps) {
  const host = useModuleHost()
  const { value: saved } = usePolled<number | undefined>(() => readLine(host), undefined, 10_000, [host.package], { remember: `usage-limit:${host.package}`, stored: true })
  return <Bar {...(saved !== undefined ? { offset: saved, onChangeOffset: (points: number) => saveLine(host, points) } : {})} />
}
