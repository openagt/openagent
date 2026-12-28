import { afterEach, describe, expect, test } from 'vitest'
import { cleanup, render } from '@testing-library/react'
import type { UiWorkState } from '../../module/places.js'
import { StateCell } from './state.js'

afterEach(cleanup)

/** What a state's mark is drawn of, colour aside: its shapes and whether it pulses. */
function shape(state: UiWorkState): string {
  const svg = render(<StateCell state={state} />).container.querySelector('svg')!
  const parts = [...svg.children].map(part => (part.tagName === 'polygon' && part.getAttribute('fill') === 'none' ? (part.getAttribute('stroke-dasharray') ? 'dashed ring' : 'ring') : part.tagName === 'polygon' ? 'cell' : part.tagName === 'g' ? 'dim cell' : part.tagName))
  const pulses = svg.classList.contains('motion-safe:animate-pulse')
  const runs = svg.querySelector('.motion-safe\\:animate-around') !== null
  cleanup()
  return `${parts.join('+')}${pulses ? ' pulsing' : ''}${runs ? ' running' : ''}`
}

describe('StateCell', () => {
  test('what works has a line running around it, what needs the person pulses as a solid cell, what is done is an outline, or a dim cell once a pull request merged, and the rest keep a shape of their own', () => {
    const shapes = (['working', 'waiting', 'done', 'failed', 'landed', 'unlanded', 'stopped', 'queued', 'idle'] as const).map(state => [state, shape(state)])
    expect(Object.fromEntries(shapes)).toEqual({
      working: 'ring+dashed ring+cell running',
      waiting: 'cell pulsing',
      done: 'ring',
      failed: 'cell+path',
      landed: 'dim cell',
      unlanded: 'cell pulsing',
      stopped: 'ring+rect',
      queued: 'dashed ring',
      idle: 'ring',
    })
  })

  test('each state has the one colour of it: done and stopped are gray', () => {
    const tone = (state: UiWorkState) => {
      const classes = render(<StateCell state={state} />).container.querySelector('svg')!.getAttribute('class')!
      cleanup()
      return classes.match(/text-[a-z-]+/)?.[0]
    }
    expect((['working', 'waiting', 'unlanded', 'failed'] as const).map(tone)).toEqual(['text-info', 'text-warning', 'text-success', 'text-danger'])
    expect((['done', 'landed', 'stopped', 'queued', 'idle'] as const).map(tone)).toEqual(Array(5).fill('text-faint-foreground'))
  })
})
