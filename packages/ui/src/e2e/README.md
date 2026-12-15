# End to end

The dashboard as a person meets it, offline. Every project here is a fixture repo (`fixture.ts`),
and its runs are the scripted host's (`fake-runs.ts`): this computer's own host, agent-driver's,
whose runs' processes are `fake-run-bin.ts` in place of `agent-runner run`, a scripted coding agent in
the seat of `claude` or `codex`. A Start goes the whole production way — the dashboard's call, the
host, a detached run writing the files the dashboard reads — and costs nothing. A session with no
project is not scripted: the host refuses it.

A word in the prompt picks what the scripted agent does:

| Word | The run |
|---|---|
| `ask` | asks "Which way?" and waits for the answer |
| `hold` | waits for `<checkout>/.openagent/go` before its first turn, so it is certainly still working |
| `commit` | commits a file, so its branch holds work to push |
| `edit` | reads the checkout's README.md and adds a line to it: an opened step says the file by its path in the project, and "Open diff" shows the change |
| `images` | makes logo.svg and chart.png in its checkout, reads a screenshot it then deletes, and names the images in its reply, beside a badge on the web and OpenAgent's marks of Claude Code and Codex; with `unfinished`, it waits for `<checkout>/.openagent/go` before its reply |
| `leave` | its coding agent leaves a small web server running and ends: the session's Activity panel and the Overview list it under Left running, with Open and Stop |
| `scratch` | its coding agent keeps a log and a screenshot in its session's scratch folder (its `TMPDIR`): the Files pane shows them under Scratch, with the disk they take |
| `design` | its coding agent puts a design with the designs command, its design.json first, then its four boards one by one: the session's Designs tab fills in, and the chat has the design's card; with `unfinished`, it waits for `<checkout>/.openagent/go` before its last board |
| `commented on the design` | a person's ask from a design's canvas, as the designs plugin sends it: its coding agent takes a few seconds over it (the canvas says "Thinking…" meanwhile), gets the design as it is now (with what was changed in it by hand), puts a board beside the one asked about, the element asked about marked out in it, and answers in the comment's thread, all with the real designs command; asked for another try at it ("Rethink this"), it does the same in another colour |
| `refuse` | the host refuses it, and the page says why |
| `agents` | its coding agent starts subagents of its own, one of which fails, and it keeps working until it is stopped; with `many`, more of them |
| `background` | its coding agent leaves the test run going in the background and waits on it, until `<checkout>/.openagent/go` or it is stopped |
| anything else | answers `done: <prompt>`, and the run ends |

Every run pauses as OpenAgent stops to start again, and goes on by itself once it is back, as
agent-runner's does: `Demo.restart()` stops the dashboard as a service's stop does and starts it again
on the same home and port.

## The backend stories: `story-*.test.ts`

The daemon's own functions, wired as `runDaemon` wires them (`harness.ts`) and called as the page
calls them: what each flow leaves on disk, and what the reads then say. No browser.

## The demo: `pnpm demo`

The real dashboard, started by its built CLI on a throwaway home (`demo.ts`) and handed the
distribution whose host scripts the runs (`distribution.ts`): a project "shop", its tickets,
queue, logs, scheduled-agents and designs plugins switched on, with two skills of its own, two
tickets, four designs (`demo-designs.ts`, one of them a page with controls of its own), a working, a waiting and a done run, a run writing a
design, and the Logs, Automations and Designs pages; and a project "blog" to add from the picker,
whose runs are scripted too, its plugins as a new project's.
OpenAgent's own updates are scripted as well (`fake-updates.ts`): a git checkout with three commits
of main out, or with `pnpm demo --npm` an install from npm with a release out, as Settings ›
Updates and the gear's dot show them, "Update automatically" switched off so they stay out until
pressed; the smoke stories' demo runs main. Walk any flow by hand.
Ctrl+C stops the runs and the dashboard, and removes the home.

## The browser smoke stories: `smoke-*.test.ts`

The demo in Chrome, driven by playwright-core (`smoke.ts`): the flows people go through most,
checked as a person sees them, with the page laid out and run, its calls over HTTP, the host and
the run's files. They need `pnpm build` and a Chrome (`CHROME_PATH`, or one where Chrome usually
is), and are skipped without one. A flow that fails leaves a screenshot in
`packages/ui/test-results/`, which CI keeps.

In a script of your own, `waitUntil: 'networkidle'` never comes: the page keeps a stream to the
daemon open. Wait for `load` and the element you need.
