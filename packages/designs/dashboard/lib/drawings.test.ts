import { describe, expect, test } from 'vitest'
import { act, renderHook } from '@testing-library/react'
import { Y } from '@openagt/ui/module'
import { DRAWINGS, drawingOf, useDrawings } from './drawings.js'

/** Two pages' documents of one room, each change of one passed to the other as the server would. */
function twoPages() {
  const [a, b] = [new Y.Doc(), new Y.Doc()]
  a.on('update', (update: Uint8Array, origin: unknown) => origin !== 'line' && Y.applyUpdate(b, update, 'line'))
  b.on('update', (update: Uint8Array, origin: unknown) => origin !== 'line' && Y.applyUpdate(a, update, 'line'))
  return { a: renderHook(() => useDrawings(a, 'ana')).result, b: renderHook(() => useDrawings(b, 'rom')).result }
}

const LINE = { kind: 'line' as const, colour: '#3b82f6', from: [0, 0] as [number, number], to: [100, 0] as [number, number] }

describe('the drawings of a design', () => {
  test('what one page draws or changes the other sees; each undoes its own changes, not the other’s', () => {
    const { a, b } = twoPages()
    let id = ''
    act(() => void (id = a.current.add({ file: 'a.html', mark: LINE, state: 'dark' })))
    expect(b.current.all).toEqual([expect.objectContaining({ id, file: 'a.html', mark: LINE, by: 'ana', state: 'dark' })])
    act(() => b.current.change(id, { ...LINE, colour: '#e5484d' }))
    expect(a.current.all[0]!.mark.colour).toBe('#e5484d')
    // Ana moves it, then takes that back: Rom's colour stays.
    act(() => a.current.change(id, { ...LINE, colour: '#e5484d', to: [100, 50] }))
    expect(b.current.all[0]!.mark).toEqual({ ...LINE, colour: '#e5484d', to: [100, 50] })
    act(() => a.current.undo())
    expect(b.current.all[0]!.mark).toEqual({ ...LINE, colour: '#e5484d' })
    act(() => a.current.redo())
    expect(b.current.all[0]!.mark).toEqual({ ...LINE, colour: '#e5484d', to: [100, 50] })
    act(() => b.current.asked([id], 'c1'))
    expect(a.current.all[0]!.asked).toBe('c1')
    act(() => b.current.remove(id))
    expect(a.current.all).toEqual([])
  })

  test('a drawing on the canvas, beside the boards, is the room’s too, in no board’s view', () => {
    const { a, b } = twoPages()
    let id = ''
    act(() => void (id = a.current.add({ mark: { ...LINE, from: [-300, -40] } })))
    expect(b.current.all).toEqual([expect.objectContaining({ id, mark: { ...LINE, from: [-300, -40] }, by: 'ana' })])
    expect(b.current.all[0]!.file).toBeUndefined()
    expect(drawingOf('x', { at: 1, mark: LINE, state: 'dark', width: 390 }), 'a view is a board’s').toEqual({ id: 'x', at: 1, mark: LINE })
  })

  test('a drag is one step of undo, each change of it going on from the last', () => {
    const { a } = twoPages()
    let id = ''
    act(() => void (id = a.current.add({ file: 'a.html', mark: LINE })))
    act(() => a.current.change(id, { ...LINE, to: [100, 10] }))
    act(() => a.current.change(id, { ...LINE, to: [100, 20] }, true))
    act(() => a.current.change(id, { ...LINE, to: [100, 30] }, true))
    act(() => a.current.undo())
    expect(a.current.all[0]!.mark).toEqual(LINE)
  })

  test('what a page put in the room is drawn only as a drawing: a colour of ours, a board of the design’s, numbers', () => {
    expect(drawingOf('x', { file: 'a.html', at: 1, mark: { ...LINE, colour: '"/><script>alert(1)</script>' } })!.mark.colour).toBe('#e5484d')
    expect(drawingOf('x', { file: '../x.html', at: 1, mark: LINE })).toBeUndefined()
    expect(drawingOf('x', { file: 7, at: 1, mark: LINE })).toBeUndefined()
    expect(drawingOf('x', { file: 'a.html', at: 1, mark: { kind: 'line', colour: '#3b82f6', from: ['0', 0], to: [1, 1] } })).toBeUndefined()
    expect(drawingOf('x', { file: 'a.html', mark: LINE }), 'no time').toBeUndefined()
    const doc = new Y.Doc()
    doc.getMap(DRAWINGS).set('bad', { file: 'a.html', at: 1, mark: { kind: 'blob' } })
    doc.getMap(DRAWINGS).set('good', { file: 'a.html', at: 2, mark: LINE })
    expect(renderHook(() => useDrawings(doc, undefined)).result.current.all.map(each => each.id)).toEqual(['good'])
  })
})
