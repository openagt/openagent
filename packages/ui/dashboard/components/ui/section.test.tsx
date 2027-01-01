import { afterEach, describe, expect, test } from 'vitest'
import { cleanup, render, screen } from '@testing-library/react'
import { InSection, Section, SmallSections } from './section.js'

afterEach(cleanup)

describe('Section', () => {
  test('is named by its heading, not the count beside it', () => {
    render(
      <Section title="Sessions" count="4 sessions">
        <p>rows</p>
      </Section>,
    )
    expect(screen.getByRole('region', { name: 'Sessions' }).textContent).toContain('rows')
    expect(screen.getByRole('heading', { name: 'Sessions 4 sessions' })).toBeTruthy()
  })

  test('inside another section, its heading is one level down', () => {
    render(
      <Section title="shop">
        <Section title="Priority 8">
          <p>rows</p>
        </Section>
      </Section>,
    )
    expect(screen.getByRole('heading', { name: 'shop', level: 2 })).toBeTruthy()
    expect(screen.getByRole('heading', { name: 'Priority 8', level: 3 })).toBeTruthy()
  })

  test('under a heading said elsewhere (a dialog\'s title), a section is a group: one level down and a size smaller', () => {
    render(
      <InSection>
        <Section title="Every agent starts with">
          <p>skills</p>
        </Section>
      </InSection>,
    )
    expect(screen.getByRole('heading', { name: 'Every agent starts with', level: 3 }).className).toContain('text-sm')
  })

  test('on a page of Settings, a section is a part of the page, no level skipped, and its heading as small as the page\'s own', () => {
    render(
      <SmallSections>
        <Section title="Accounts">
          <Section title="Claude Code">
            <p>rows</p>
          </Section>
        </Section>
      </SmallSections>,
    )
    expect(screen.getByRole('heading', { name: 'Accounts', level: 2 }).className).toContain('text-sm')
    expect(screen.getByRole('heading', { name: 'Claude Code', level: 3 }).className).toContain('text-sm')
  })
})
