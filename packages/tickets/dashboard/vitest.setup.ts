import { vi } from 'vitest'

// The project's sessions, as sessions' shared part reads them: none, unless a test's host is given some (`test-host.tsx`).
vi.mock('@openagt/sessions-ui/parts', async original => ({ ...(await original<object>()), readAgents: vi.fn(async () => []) }))
