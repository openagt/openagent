import { describe, expect, it } from 'vitest'
import { describeAgentProviderSessionLink } from './agent-provider-session-link.js'

describe('describeAgentProviderSessionLink', () => {
  it('returns null when there is no link', () => {
    expect(describeAgentProviderSessionLink(null)).toBeNull()
    expect(describeAgentProviderSessionLink({})).toBeNull()
    expect(describeAgentProviderSessionLink({ agentProviderSessionId: 'abc' })).toBeNull()
  })

  it('returns null for the generic Claude Code entry (opens the product page, not the session)', () => {
    expect(describeAgentProviderSessionLink({ agentProviderSessionLink: 'https://claude.ai/code', agentProviderSessionId: '532ccc4b' })).toBeNull()
  })

  it('returns null for a literal link that does not encode the id', () => {
    expect(describeAgentProviderSessionLink({ agentProviderSessionLink: 'https://foo.test', agentProviderSessionId: 'x1' })).toBeNull()
  })

  it('returns null before the id is reported', () => {
    expect(describeAgentProviderSessionLink({ agentProviderSessionLink: 'https://claude.ai/code' })).toBeNull()
  })

  it('returns a link only for a real deep link that encodes the id', () => {
    const view = describeAgentProviderSessionLink({ agentProviderSessionLink: 'https://example.com/s/532ccc4b', agentProviderSessionId: '532ccc4b' })
    expect(view).toEqual({ href: 'https://example.com/s/532ccc4b', label: 'Open session (532ccc4b) ↗' })
  })
})
