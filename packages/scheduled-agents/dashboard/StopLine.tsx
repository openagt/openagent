// The scheduler's stop line on the usage card (`usage.line`): where the person's automations stop
// on each of their accounts, their own line, read every 10 seconds and drawn on the card's bars,
// whose handle saves a new one. The card says under it why a save failed.
import { useModuleHost, usePolled, type UiUsageLineProps } from '@openagt/ui/module'
import { readSpendOffset, saveSpendOffset } from './schedulers.js'

export function StopLine({ projects, Bar }: UiUsageLineProps) {
  const host = useModuleHost()
  const key = projects.map(p => p.id).join(',')
  const { value: saved } = usePolled<number | undefined>(() => readSpendOffset(host, projects), undefined, 10_000, [host.package, key], { remember: `usage-limit:${host.package}`, stored: true })
  return <Bar {...(saved !== undefined ? { offset: saved, onChangeOffset: (points: number) => saveSpendOffset(host, projects, points) } : {})} />
}
