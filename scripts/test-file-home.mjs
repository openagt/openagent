// Loaded first in each test file's own process (`test-node.mjs` passes it with `--import`): the file
// gets a config home of its own, inside the run's throwaway one, and with it a sessions home of its
// own (`$XDG_CONFIG_HOME/openagent-sessions`). Test files run at once, and the sessions of two of them
// started at the same fixed time have the same id: they shared a session's folder, and one's end
// took the other's (#2800: "a session stopped while its checkout is made is not started" ended failed;
// a run's branch was kept because another file's session of the same id held its session's folder).
// What a test starts inherits it, as it inherited the run's.
import { mkdtempSync } from 'node:fs'
import { join } from 'node:path'

const home = process.env.XDG_CONFIG_HOME
if (home) process.env.XDG_CONFIG_HOME = mkdtempSync(join(home, 'file-'))
// Says to `only-by-test-node.mjs`, which every test file imports, that this process has its throwaway
// home. In the process, not in its environment: what a test starts would inherit that.
if (home) globalThis[Symbol.for('openagent.test-home')] = true
