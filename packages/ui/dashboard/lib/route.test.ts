import { describe, it, expect } from 'vitest'
import { parseRoute, formatRoute, keepPageQuery, type Route } from './route.js'
import { projectAddresses, NO_PROJECTS } from '../../src/project-address.js'

// Two projects named `shop` (the second one added gets its id as its address), one named `app`,
// and one named as a page's word.
const projects = projectAddresses(['shop-1abc', 'app-a1', 'shop-2def', 'logs-9zz'], ['logs', 'tickets'])
const parse = (url: string): Route => parseRoute(url, projects)
const format = (route: Route): string => formatRoute(route, projects)

describe('parseRoute', () => {
  it('reads the Overview of every project from the root', () => {
    expect(parse('/')).toEqual({ projectId: null, sessionId: null })
    expect(parse('')).toEqual({ projectId: null, sessionId: null })
  })

  it('reads a module page over every project', () => {
    expect(parse('/logs')).toEqual({ projectId: null, sessionId: null, page: 'logs', pagePath: [] })
    expect(parse('/logs/a%20b/c')).toEqual({ projectId: null, sessionId: null, page: 'logs', pagePath: ['a b', 'c'] })
  })

  it("reads a project's Overview at its address (#2636)", () => {
    expect(parse('/app')).toEqual({ projectId: null, sessionId: null, scope: 'app-a1' })
    expect(parse('/shop-2def')).toEqual({ projectId: null, sessionId: null, scope: 'shop-2def' })
    expect(parse('/logs-9zz')).toEqual({ projectId: null, sessionId: null, scope: 'logs-9zz' })
    expect(parse('/app?all')).toEqual({ projectId: null, sessionId: null, scope: 'app-a1' })
  })

  it("reads a project's New agent session page after its address, with the project picked", () => {
    expect(parse('/app/new')).toEqual({ projectId: 'app-a1', sessionId: null, scope: 'app-a1' })
    expect(parse('/shop-2def/new')).toEqual({ projectId: 'shop-2def', sessionId: null, scope: 'shop-2def' })
    expect(parse('/logs-9zz/new')).toEqual({ projectId: 'logs-9zz', sessionId: null, scope: 'logs-9zz' })
  })

  it('reads a session with no project, and its New agent session page, by the word session, with every project showing', () => {
    expect(parse('/session')).toEqual({ projectId: 'session', sessionId: null })
    expect(parse('/session/2026-07-19T12-00-00-000Z')).toEqual({ projectId: 'session', sessionId: '2026-07-19T12-00-00-000Z' })
    expect(format({ projectId: 'session', sessionId: '2026-07-19T12-00-00-000Z' })).toBe('/session/2026-07-19T12-00-00-000Z')
    expect(format({ projectId: 'session', sessionId: null })).toBe('/session')
    // No project named session takes the word: its id is its address.
    const named = projectAddresses(['session-1abc'], [])
    expect(named.addressOf('session-1abc')).toBe('session-1abc')
    expect(parseRoute('/session', named)).toEqual({ projectId: 'session', sessionId: null })
  })

  it('keeps the project picked over a session opened from its list, by its address; a word that names no project picks none', () => {
    expect(parse('/session/2026-07-19T12-00-00-000Z?in=app')).toEqual({ projectId: 'session', sessionId: '2026-07-19T12-00-00-000Z', scope: 'app-a1' })
    expect(format({ projectId: 'session', sessionId: '2026-07-19T12-00-00-000Z', scope: 'app-a1' })).toBe('/session/2026-07-19T12-00-00-000Z?in=app')
    expect(parse('/session/2026-07-19T12-00-00-000Z?in=nowhere')).toEqual({ projectId: 'session', sessionId: '2026-07-19T12-00-00-000Z' })
  })

  it("reads a project's agent: a second segment that starts with a digit", () => {
    expect(parse('/app/2026-07-19T12-00-00-000Z')).toEqual({ projectId: 'app-a1', sessionId: '2026-07-19T12-00-00-000Z', scope: 'app-a1' })
  })

  it("reads a project's module pages: a second segment that is a word", () => {
    expect(parse('/app/logs')).toEqual({ projectId: null, sessionId: null, page: 'logs', pagePath: [], scope: 'app-a1' })
    expect(parse('/app/tickets/2026-07-20_do-the-thing.md/plan')).toEqual({
      projectId: null,
      sessionId: null,
      page: 'tickets',
      pagePath: ['2026-07-20_do-the-thing.md', 'plan'],
      scope: 'app-a1',
    })
  })

  it('reads a project named by its id as that project', () => {
    expect(parse('/app-a1')).toEqual({ projectId: null, sessionId: null, scope: 'app-a1' })
    expect(parse('/app-a1/new')).toEqual({ projectId: 'app-a1', sessionId: null, scope: 'app-a1' })
    expect(parse('/shop-1abc/logs')).toEqual({ projectId: null, sessionId: null, page: 'logs', pagePath: [], scope: 'shop-1abc' })
  })

  it('reads a first segment no project has and no page can be as a project nobody registered', () => {
    expect(parse('/gone-7x/1-run')).toEqual({ projectId: 'gone-7x', sessionId: '1-run', scope: 'gone-7x' })
    expect(parse('/gone-7x')).toEqual({ projectId: null, sessionId: null, scope: 'gone-7x' })
    // A word is a page's, even one no package adds: the page then says so.
    expect(parse('/gone')).toEqual({ projectId: null, sessionId: null, page: 'gone', pagePath: [] })
  })

  it('ignores a trailing slash and extra segments', () => {
    expect(parse('/app/1-run/')).toEqual({ projectId: 'app-a1', sessionId: '1-run', scope: 'app-a1' })
    expect(parse('/app/1-run/whatever')).toEqual({ projectId: 'app-a1', sessionId: '1-run', scope: 'app-a1' })
    expect(parse('/app/new/whatever')).toEqual({ projectId: 'app-a1', sessionId: null, scope: 'app-a1' })
  })

  it('decodes segments, and keeps a malformed one as typed', () => {
    expect(parse('/a%20b-1/1%2Fd')).toEqual({ projectId: 'a b-1', sessionId: '1/d', scope: 'a b-1' })
    expect(parse('/%E0%A4%A')).toEqual({ projectId: null, sessionId: null, scope: '%E0%A4%A' })
  })

  it('reads Settings at its own address, by its entry, with no page or project under it (#2638)', () => {
    expect(parse('/settings')).toEqual({ projectId: null, sessionId: null, settings: '' })
    expect(parse('/settings/')).toEqual({ projectId: null, sessionId: null, settings: '' })
    expect(parse('/settings/skills')).toEqual({ projectId: null, sessionId: null, settings: 'skills' })
    expect(parse('/settings/skills?all')).toEqual({ projectId: null, sessionId: null, settings: 'skills' })
  })

  it('reads `?settings=` as nothing: the query is no address of Settings', () => {
    expect(parse('/?settings=agent')).toEqual({ projectId: null, sessionId: null })
    expect(parse('/app/1-run?settings=skills&item=x')).toEqual({ projectId: 'app-a1', sessionId: '1-run', scope: 'app-a1' })
  })

  it('names a project by its name only once the projects are known', () => {
    expect(parseRoute('/app', NO_PROJECTS)).toEqual({ projectId: null, sessionId: null, page: 'app', pagePath: [] })
    expect(parseRoute('/app/new', NO_PROJECTS)).toEqual({ projectId: null, sessionId: null, page: 'app', pagePath: ['new'] })
    expect(parseRoute('/app-a1', NO_PROJECTS)).toEqual({ projectId: null, sessionId: null, scope: 'app-a1' })
  })
})

describe('a page inside a Settings entry, as a link from elsewhere names it', () => {
  it('is the segment after its entry, encoded, and none with no entry', () => {
    const at = 'shop-b2/a & b?'
    const route = parse(`/settings/skills/${encodeURIComponent(at)}`)
    expect(route).toEqual({ projectId: null, sessionId: null, settings: 'skills', settingsItem: at })
    expect(format(route)).toBe('/settings/skills/shop-b2%2Fa%20%26%20b%3F')
    expect(parse(format(route))).toEqual(route)
    expect(format({ projectId: null, sessionId: null, settings: '', settingsItem: at })).toBe('/settings')
    expect(parse('/settings/skills/x/whatever')).toEqual({ projectId: null, sessionId: null, settings: 'skills', settingsItem: 'x' })
  })

  it("names a project by its address, as the project's own pages do, and still reads it by its id (#2846)", () => {
    const tab = (entry: string, project: string): Route => ({ projectId: null, sessionId: null, settings: entry, settingsItem: project })
    expect(format(tab('skills', 'app-a1'))).toBe('/settings/skills/app')
    expect(format(tab('plugins', 'shop-1abc'))).toBe('/settings/plugins/shop')
    expect(format(tab('project', 'shop-2def'))).toBe('/settings/project/shop-2def')
    expect(parse('/settings/skills/app')).toEqual(tab('skills', 'app-a1'))
    expect(parse('/settings/plugins/shop')).toEqual(tab('plugins', 'shop-1abc'))
    expect(parse('/settings/project/app-a1')).toEqual(tab('project', 'app-a1'))
    expect(parse('/settings/plugins')).toEqual({ projectId: null, sessionId: null, settings: 'plugins' })
  })
})

describe('formatRoute', () => {
  it('writes each route, the project first by its address', () => {
    expect(format({ projectId: null, sessionId: null })).toBe('/')
    expect(format({ projectId: null, sessionId: null, page: 'logs' })).toBe('/logs')
    expect(format({ projectId: 'app-a1', sessionId: null, scope: 'app-a1' })).toBe('/app/new')
    expect(format({ projectId: null, sessionId: null, scope: 'app-a1' })).toBe('/app')
    expect(format({ projectId: null, sessionId: null, page: 'logs', scope: 'app-a1' })).toBe('/app/logs')
    expect(format({ projectId: null, sessionId: null, page: 'tickets', pagePath: ['a.md', 'plan'], scope: 'app-a1' })).toBe('/app/tickets/a.md/plan')
    expect(format({ projectId: 'app-a1', sessionId: '1-run', scope: 'app-a1' })).toBe('/app/1-run')
    expect(format({ projectId: 'shop-2def', sessionId: null, scope: 'shop-2def' })).toBe('/shop-2def/new')
    expect(format({ projectId: null, sessionId: null, page: 'logs', scope: 'logs-9zz' })).toBe('/logs-9zz/logs')
  })

  it('has no session without a project', () => {
    expect(format({ projectId: null, sessionId: '1-run' })).toBe('/')
  })

  it('encodes segments', () => {
    expect(format({ projectId: 'a b-1', sessionId: '1/d', scope: 'a b-1' })).toBe('/a%20b-1/1%2Fd')
  })

  it('writes Settings at its own address, whatever page and project the route names beside it (#2639)', () => {
    expect(format({ projectId: null, sessionId: null, settings: '' })).toBe('/settings')
    expect(format({ projectId: null, sessionId: null, settings: 'appearance' })).toBe('/settings/appearance')
    expect(format({ projectId: 'app-a1', sessionId: '1-run', scope: 'app-a1', settings: 'sessions' })).toBe('/settings/sessions')
    expect(format({ projectId: null, sessionId: null, scope: 'app-a1', settings: 'appearance' })).toBe('/settings/appearance')
    expect(format({ projectId: null, sessionId: null, settings: 'project', settingsItem: 'app-a1' })).toBe('/settings/project/app')
  })

  it('round-trips', () => {
    for (const route of [
      { projectId: null, sessionId: null },
      { projectId: 'app-a1', sessionId: null, scope: 'app-a1' },
      { projectId: 'app-a1', sessionId: '1-run', scope: 'app-a1' },
      { projectId: 'app-a1', sessionId: '1-run' },
      { projectId: 'shop-2def', sessionId: '1-run', scope: 'shop-2def' },
      { projectId: 'a b-1', sessionId: '1/d', scope: 'a b-1' },
      { projectId: null, sessionId: null, settings: '' },
      { projectId: null, sessionId: null, settings: 'sessions' },
      { projectId: null, sessionId: null, settings: 'project', settingsItem: 'app-a1' },
      { projectId: null, sessionId: null, scope: 'app-a1' },
      { projectId: null, sessionId: null, page: 'tickets', pagePath: ['2026-07-20_thing.md', 'plan'], scope: 'app-a1' },
      { projectId: null, sessionId: null, page: 'logs', pagePath: [] },
      { projectId: null, sessionId: null, page: 'logs', pagePath: ['a b', 'c'] },
      { projectId: null, sessionId: null, page: 'logs', pagePath: [], scope: 'logs-9zz' },
    ]) {
      expect(parse(format(route))).toEqual(route)
    }
  })
})

describe('the picked project (#1513)', () => {
  it("on a project's session page, the picked project is that project unless `?all` says every project shows", () => {
    expect(parse('/app/1-run?all')).toEqual({ projectId: 'app-a1', sessionId: '1-run' })
    expect(format({ projectId: 'app-a1', sessionId: '1-run' })).toBe('/app/1-run?all')
  })

  it('a project\'s New agent session page always picks its project, `?all` or not (#2865)', () => {
    expect(parse('/app/new?all')).toEqual({ projectId: 'app-a1', sessionId: null, scope: 'app-a1' })
    expect(format({ projectId: 'app-a1', sessionId: null })).toBe('/app/new')
    expect(format({ projectId: 'app-a1', sessionId: null, scope: 'shop-1abc' })).toBe('/app/new')
  })

  it('has no `?all` anywhere else, and no `?project=`', () => {
    expect(parse('/logs?all')).toEqual({ projectId: null, sessionId: null, page: 'logs', pagePath: [] })
    expect(parse('/app/logs?all')).toEqual({ projectId: null, sessionId: null, page: 'logs', pagePath: [], scope: 'app-a1' })
    expect(parse('/?project=app-a1')).toEqual({ projectId: null, sessionId: null })
  })

  it("keeps what a page mirrored into the query, and drops what is the route's own", () => {
    expect(keepPageQuery('/app/tickets', '?q=races')).toBe('/app/tickets?q=races')
    expect(keepPageQuery('/', '?all')).toBe('/')
    // A project's agent page says "every project" with a bare word, and drops it when one is picked.
    expect(keepPageQuery('/app/1-run?all', '?q=races')).toBe('/app/1-run?q=races&all')
    expect(keepPageQuery('/app/1-run', '?all&q=races')).toBe('/app/1-run?q=races')
  })
})
