import { describe, expect, it } from 'vitest'
import { describeCodingAgentSessionLink } from './coding-agent-session-link.js'

describe('describeCodingAgentSessionLink', () => {
  it('returns null when there is no link', () => {
    expect(describeCodingAgentSessionLink(null)).toBeNull()
    expect(describeCodingAgentSessionLink({})).toBeNull()
    expect(describeCodingAgentSessionLink({ codingAgentSessionId: 'abc' })).toBeNull()
  })

  it('returns null for the generic Claude Code entry (opens the product page, not the session)', () => {
    expect(describeCodingAgentSessionLink({ codingAgentSessionLink: 'https://claude.ai/code', codingAgentSessionId: '532ccc4b' })).toBeNull()
  })

  it('returns null for a literal link that does not encode the id', () => {
    expect(describeCodingAgentSessionLink({ codingAgentSessionLink: 'https://foo.test', codingAgentSessionId: 'x1' })).toBeNull()
  })

  it('returns null before the id is reported', () => {
    expect(describeCodingAgentSessionLink({ codingAgentSessionLink: 'https://claude.ai/code' })).toBeNull()
  })

  it('returns a link only for a real deep link that encodes the id', () => {
    const view = describeCodingAgentSessionLink({ codingAgentSessionLink: 'https://example.com/s/532ccc4b', codingAgentSessionId: '532ccc4b' })
    expect(view).toEqual({ href: 'https://example.com/s/532ccc4b', label: 'Open session (532ccc4b) ↗' })
  })
})
