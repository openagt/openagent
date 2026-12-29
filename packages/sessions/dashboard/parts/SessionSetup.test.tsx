import { afterEach, expect, test } from 'vitest'
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { SetupGroup, SetupRow, SetupRows, useRowSaves } from './SessionSetup.js'

afterEach(cleanup)

function Form() {
  const saves = useRowSaves()
  const pick = (name: string) => (
    <SetupRow label="Model">
      <button type="button" onClick={() => void saves.confirm(Promise.resolve({ ok: true }))}>
        {name}
      </button>
    </SetupRow>
  )
  return (
    <SetupRows saves={saves}>
      <SetupGroup label="Claude Code">{pick('Opus')}</SetupGroup>
      <SetupGroup label="Codex">{pick('Astra')}</SetupGroup>
    </SetupRows>
  )
}

test('of two groups with a row of the same name, only the one picked in says "Saved" (#3232)', async () => {
  render(<Form />)
  fireEvent.click(screen.getByRole('button', { name: 'Astra' }))
  await waitFor(() => expect(screen.getAllByText('Saved').map(mark => mark.closest('section')?.getAttribute('aria-label'))).toEqual(['Codex']))
})
