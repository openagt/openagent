import { describe, expect, test } from 'vitest'
import { navRowClass } from './nav-row.js'

describe('a row of navigation', () => {
  test("its name and its icon are in the text's colour, picked or not, in both themes: no grey row (his pick, 12-09)", () => {
    for (const picked of [true, false]) {
      const classes = navRowClass(picked).split(' ')
      expect(classes).toContain('text-foreground')
      expect(classes.filter(each => each.includes('muted-foreground') || each.startsWith('dark:'))).toEqual([])
    }
  })

  test('the picked row is told by its fill alone; the pointer on another fills it half as much', () => {
    expect(navRowClass(true).split(' ')).toContain('bg-foreground/8')
    expect(navRowClass(false).split(' ')).toEqual(expect.arrayContaining(['hover:bg-foreground/4', 'active:bg-foreground/8']))
    expect(navRowClass(false).split(' ')).not.toContain('bg-foreground/8')
  })
})
