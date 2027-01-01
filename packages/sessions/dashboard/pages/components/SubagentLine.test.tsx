import { afterEach, expect, test, vi } from 'vitest'
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import type { SubagentRow } from '../lib/subagents.js'

vi.mock('../../parts/server.js', () => ({ sessionsServer: { agents: () => new Promise(() => {}), naming: () => new Promise(() => {}) } }))
const { SubagentSteps } = await import('./SubagentLine.js')

afterEach(cleanup)

const working = (key: string, name: string): SubagentRow => ({ key, name, status: 'running', working: true, startedAt: '2026-10-01T10:00:00.000Z', call: { id: key, status: 'working', calls: 0 } })
const done = (key: string, name: string): SubagentRow => ({ key, name, status: 'done', working: false, startedAt: '2026-10-01T10:00:00.000Z', endedAt: '2026-10-01T10:00:20.000Z', call: { id: key, status: 'ended', calls: 1 } })

test('one subagent is its row: its name, what it sent in one line, how long it took; a click opens it', () => {
  const opened: string[] = []
  render(<SubagentSteps rows={[done('a', 'Map the pages')]} reports={new Map([['a', '## Result\n\nThe pages are **served** by server.ts.\nMore.']])} onOpen={key => opened.push(key)} />)
  const row = screen.getByRole('button', { name: 'Open the subagent: Map the pages' })
  expect(row.textContent).toContain('Result')
  expect(row.textContent).toContain('20s')
  expect(row.querySelector('.bg-current.text-muted-foreground')).toBeTruthy()
  fireEvent.click(row)
  expect(opened).toEqual(['a'])
})

test('several are one row that counts them and how they stand, opening to a row each', () => {
  render(<SubagentSteps rows={[working('a', 'Map the pages'), done('b', 'Read the theme tokens')]} />)
  const line = screen.getByRole('button', { name: '2 subagents' })
  expect(line.textContent).toBe('2 subagents1 working · 1 done')
  expect(line.querySelector('.bg-current.text-info')).toBeTruthy()
  expect(screen.queryByRole('button', { name: 'Open the subagent: Map the pages' })).toBeNull()
  fireEvent.click(line)
  expect(screen.getByRole('button', { name: 'Open the subagent: Map the pages' })).toBeTruthy()
  expect(screen.getByRole('button', { name: 'Open the subagent: Read the theme tokens' })).toBeTruthy()
})

test('subagents the person stopped are counted as stopped, not failed', () => {
  const ended = (key: string, status: 'stopped' | 'failed'): SubagentRow => ({ ...done(key, key), status, call: { id: key, status, calls: 1 } })
  render(<SubagentSteps rows={[ended('a', 'stopped'), ended('b', 'stopped'), ended('c', 'failed')]} />)
  expect(screen.getByRole('button', { name: '3 subagents' }).textContent).toBe('3 subagents1 failed · 2 stopped')
})
