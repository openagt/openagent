---
name: rough-use
description: "Use OpenAgent roughly, by script, as a person in a hurry on a bad connection would, and fix the small bugs that turn up."
disable-model-invocation: true
schedule:
  every: 1d
---

Use OpenAgent roughly, by script, as a person in a hurry on a bad connection would, and fix the small bugs that turn up.

Why, and what it found so far: https://github.com/openagt/openagent/issues/3395. There @brillout, who can write to the project, asked for this automation, and for its pull requests to merge on their own at an uncertainty of 1 or less.

One run is one area of OpenAgent, about ten scenarios, and at most one pull request.

## 1. Pick the area

- Read what the earlier runs of this automation tried: `logs --limit 1000` lists every run, theirs have `/rough-use` as `intent`; `logs show <id>` has each one's final message. Read the last ten.
- Take the area tried longest ago or never: starting sessions, messages to a session, the message box, questions an agent asks, Files and Changes, Commit and pull requests, Automations, Tickets and Queue, Designs, Logs, profiles and saved prompts, projects and repositories, Settings, notifications.
- Leave an area that an open pull request changes (`gh pr list`).

## 2. Use it roughly

Mix these, two or three in one scenario:

- **At once:** the same press or call many times, two tabs, two people.
- **A bad connection:** offline and back, an answer that comes late, an answer that is lost after the change was made.
- **At the wrong moment:** OpenAgent restarted, the page reloaded or left, a session stopped or deleted while something is under way.
- **Odd input:** a very long text, an empty one, names with spaces, `#`, `%`, quotes, emoji or another alphabet, a folder where a file is expected.

After each, check four rules:

1. Nothing a person typed or saved is lost.
2. Nothing happens twice that was asked for once.
3. Nothing shown is false: no "saved" for what was not, no error for what worked.
4. Nothing hangs, and the page threw no error.

Use only throwaway dashboards, never the OpenAgent this computer runs, and never a real coding agent. After `pnpm build` and, in `packages/dashboard`, `pnpm exec tsc -p tsconfig.test.json`, put a script into `packages/dashboard/dist-test/e2e/` (git ignores it) and run it from `packages/dashboard`:

```js
import { chromium } from 'playwright-core'
import { resolveChromePath } from '@openagt/util-chrome'
import { startDemo } from './demo.js'

const demo = await startDemo() // a dashboard of its own, in a home of its own
const browser = await chromium.launch({ executablePath: await resolveChromePath() })
try {
  // As the page calls the server: package, function, project, input
  const sessions = (name, input) => demo.callPart('@openagt/sessions', name, demo.project.id, input)
  const started = await Promise.all([1, 2, 3].map(i => sessions('start', { prompt: `number ${i};` })))
  await Promise.all(started.map(({ agentId }) => demo.waitAgent(agentId, ['done'])))
  console.log((await demo.agentsOf(demo.project.id)).length) // 3
  // As a person does it, the answer to the first start lost on its way back
  const page = await browser.newPage()
  page.on('pageerror', error => console.log('the page threw', error.message))
  let calls = 0
  await page.route('**/_rpc/**/start', async route => (calls++ === 0 ? (await route.fetch(), await route.abort()) : route.continue()))
  await page.goto(`${demo.url}/${demo.project.id}`)
  await page.getByRole('textbox').first().click()
  await page.keyboard.type('once;')
  await page.keyboard.press('Enter')
  await page.waitForTimeout(4000)
  console.log(calls, (await demo.agentsOf(demo.project.id)).length) // 2 calls, 4 sessions
} finally {
  await browser.close()
  await demo.stop()
}
process.exit(0)
```

`demo.ts` in `packages/dashboard/src/e2e` says what else a demo can do (`restart`). The top of `fake-run-bin.ts` there says which words in a prompt make the scripted agent wait, ask, commit or fail; a word counts inside another too, so "task" makes it ask.

## 3. Prove each find

- Most first finds are a scenario set up wrongly. Look at a screenshot and the session's log, and run it again on its own.
- Look whether it is known: `gh issue list --state all --search`, `gh pr list --state all --search`.
- Then write the test that fails because of it.

## 4. Fix the ones worth it

Fix a find when all three hold:

- **It is proven:** a test fails without the fix and passes with it.
- **It matters:** it loses work, says something false, or blocks someone. Not a case that will never happen.
- **It is a quick fix:** no significant amount of code or business logic, no change of what a package exports, no new dependency.

One commit for each fix, all in one pull request. Run the whole test suite of every package you touch. Its text says what was tried, not only what was fixed.

A find that matters but is no quick fix: open an issue, unless there is one. Any other find: only name it in your final message.

## 5. End with what the next run needs

Your final message: the area, each scenario in one line with how it went, what you fixed, and what you left and why. When everything held, say so and open no pull request.
