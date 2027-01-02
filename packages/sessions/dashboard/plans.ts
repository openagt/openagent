// The plans a coding agent's account can be on, as the Usage card says them: what each is called, and
// how much it lets the account use beside the others, whichever service it is of (#3361).

export interface Plan {
  /** Its name, as its service's own pages say it; none where the login does not name its plan. */
  label?: string
  /**
   * How much it lets the account use in a week: Claude Pro and ChatGPT Plus are 1, taken as the same
   * amount of work, as both services say their bigger plans as so many times those. A plan with no
   * size published is counted by its price beside its service's next one.
   */
  capacity: number
}

/** By the name the login gives its plan (`LoginWho.plan`), in small letters. */
const PLANS: Record<'claude' | 'codex' | 'opencode', Record<string, Required<Plan>>> = {
  claude: {
    pro: { label: 'Pro', capacity: 1 },
    team: { label: 'Team', capacity: 1.25 },
    max: { label: 'Max', capacity: 5 },
    ultra: { label: 'Ultra', capacity: 20 },
  },
  codex: {
    // It has no price to count by: a guess, so that its bar and its share are small, not none.
    free: { label: 'Free', capacity: 0.1 },
    go: { label: 'Go', capacity: 0.4 },
    plus: { label: 'Plus', capacity: 1 },
    team: { label: 'Business', capacity: 1 },
    self_serve_business_usage_based: { label: 'Business', capacity: 1 },
    self_serve_business_prolite: { label: 'Business Premium', capacity: 5 },
    prolite: { label: 'Pro 100', capacity: 5 },
    pro: { label: 'Pro 200', capacity: 20 },
    promax: { label: 'Pro 500', capacity: 50 },
  },
  // Each of its account's logins has a plan of its own, at its own service.
  opencode: {},
}

/** The plan a login says it is on; one not known here goes by the name the login gives it, and counts as 1. */
export function planOf(agent: keyof typeof PLANS, plan: string | undefined): Plan {
  if (plan === undefined) return { capacity: 1 }
  return PLANS[agent][plan.toLowerCase()] ?? { label: plan.charAt(0).toUpperCase() + plan.slice(1), capacity: 1 }
}
