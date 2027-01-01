import { afterEach, describe, expect, test, vi } from 'vitest'
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { forgetRemembered } from '../lib/use-async.js'

const onPerson = vi.hoisted(() => vi.fn())
vi.mock('../rpc/person.js', () => ({ onPerson }))
// The menu's theme row has its own suite; here it is the row's name.
vi.mock('./ThemeSubmenu.js', () => ({ ThemeSubmenu: () => <div role="menuitem">Theme</div> }))

const { PersonMenu } = await import('./PersonMenu.js')

afterEach(() => {
  cleanup()
  forgetRemembered()
  onPerson.mockReset()
})

describe('PersonMenu', () => {
  test("the person's picture, opening their whole name and the theme: no Settings (the gear is right above), no update, nothing to set up, and no dot", async () => {
    onPerson.mockResolvedValue({ name: 'Ada Lovelace', login: 'ada', avatar: 'https://avatars.githubusercontent.com/u/1' })
    const { container } = render(<PersonMenu />)
    const picture = await screen.findByRole('button', { name: 'Ada Lovelace: your menu' })
    expect(container.querySelector('img')?.getAttribute('src')).toBe('https://avatars.githubusercontent.com/u/1')
    expect(container.querySelector('[data-testid="missing-dot"]')).toBeNull()
    fireEvent.click(picture)
    expect(screen.getByText('Ada Lovelace')).toBeTruthy()
    expect(screen.getByText('@ada')).toBeTruthy()
    expect(screen.getAllByRole('menuitem').map(item => item.textContent)).toEqual(['Theme'])
  })

  test('drawn again, as a phone draws its sidebar at each opening, the picture shows the person at once, while they are asked again', async () => {
    onPerson.mockResolvedValue({ name: 'Ada Lovelace', login: 'ada' })
    const first = render(<PersonMenu />)
    await screen.findByRole('button', { name: 'Ada Lovelace: your menu' })
    first.unmount()
    onPerson.mockImplementation(() => new Promise(() => {}))
    render(<PersonMenu />)
    expect(screen.getByRole('button', { name: 'Ada Lovelace: your menu' })).toBeTruthy()
  })

  test('with no picture, or one that does not load, their initials', async () => {
    onPerson.mockResolvedValue({ name: 'Ada Lovelace', avatar: 'https://example.com/gone.png' })
    const { container } = render(<PersonMenu />)
    await screen.findByRole('button', { name: 'Ada Lovelace: your menu' })
    fireEvent.error(container.querySelector('img')!)
    expect(container.querySelector('img')).toBeNull()
    expect(screen.getByText('AL')).toBeTruthy()
  })

  test('with no picture, the two letters the person’s sessions are marked with: a one-word name is its first two', async () => {
    onPerson.mockResolvedValue({ name: 'Demo' })
    render(<PersonMenu />)
    await screen.findByRole('button', { name: 'Demo: your menu' })
    expect(screen.getByText('DE')).toBeTruthy()
  })
})

describe('PersonMenu on a computer shared by a team', () => {
  test('the person is who signed in with GitHub, and the menu signs them out', async () => {
    // The shell reads the person signed in (`onPerson`); the team says where they are signed in, for Sign out.
    onPerson.mockResolvedValue({ name: 'Suleiman Shahbari', login: 'suleimansh', team: true })
    const { TeamContext } = await import('../lib/team.js')
    const team = { on: true as const, name: 'experiment', owners: [{ login: 'nitedani', id: 1 }], person: { login: 'suleimansh', id: 2, name: 'Suleiman Shahbari' }, members: [] }
    render(
      <TeamContext.Provider value={{ team, reload: async () => {} }}>
        <PersonMenu />
      </TeamContext.Provider>,
    )
    fireEvent.click(await screen.findByRole('button', { name: 'Suleiman Shahbari: your menu' }))
    expect(screen.getByText('@suleimansh')).toBeTruthy()
    expect(screen.getAllByRole('menuitem').map(item => item.textContent)).toEqual(['Theme', 'Sign out of experiment'])
  })
})
