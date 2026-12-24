import { memo, useState } from 'react'
import { fireEvent, render, screen } from '@testing-library/react'
import { describe, expect, it } from 'vitest'
import { unchanged, usePresses } from './unchanged.js'

describe('unchanged', () => {
  it('compares plain data by what it holds', () => {
    expect(unchanged({ prs: [{ number: 1, state: 'open' }], work: undefined }, { prs: [{ number: 1, state: 'open' }], work: undefined })).toBe(true)
    expect(unchanged({ prs: [{ number: 1, state: 'open' }] }, { prs: [{ number: 1, state: 'merged' }] })).toBe(false)
    expect(unchanged({ a: 1 }, { a: 1, b: undefined })).toBe(false)
    expect(unchanged([1, 2], [1, 2, 3])).toBe(false)
    expect(unchanged(null, {})).toBe(false)
    expect(unchanged(Number.NaN, Number.NaN)).toBe(true)
  })

  it('takes a function, or anything that is no plain data, as the same only when it is the very same', () => {
    const press = () => {}
    expect(unchanged({ onClick: press }, { onClick: press })).toBe(true)
    expect(unchanged({ onClick: () => {} }, { onClick: () => {} })).toBe(false)
    expect(unchanged(new Date(0), new Date(0))).toBe(false)
  })
})

describe('a list whose rows are drawn again only when they changed', () => {
  it('draws a row once while its list is drawn again and again, and its press does what the list asks now', () => {
    const drawn: string[] = []
    const pressed: string[] = []
    const Row = memo(function Row({ name, marks, onClick }: { name: string; marks: string[]; onClick: () => void }) {
      drawn.push(name)
      return <button onClick={onClick}>{name}</button>
    }, unchanged)
    function List() {
      const [draws, setDraws] = useState(0)
      const [renamed, setRenamed] = useState(false)
      const pressOf = usePresses((key: string) => () => pressed.push(`${key} at draw ${draws}`))
      return (
        <>
          <button onClick={() => setDraws(draws + 1)}>again</button>
          <button onClick={() => setRenamed(true)}>rename</button>
          {['a', 'b'].map(key => (
            <Row key={key} name={key === 'b' && renamed ? 'B' : key} marks={[key]} onClick={pressOf(key)} />
          ))}
        </>
      )
    }
    render(<List />)
    fireEvent.click(screen.getByText('again'))
    fireEvent.click(screen.getByText('again'))
    expect(drawn).toEqual(['a', 'b'])
    fireEvent.click(screen.getByText('a'))
    expect(pressed).toEqual(['a at draw 2'])
    // The row that changed is drawn again, alone.
    fireEvent.click(screen.getByText('rename'))
    expect(drawn).toEqual(['a', 'b', 'B'])
  })
})
