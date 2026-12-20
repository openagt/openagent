# @openagt/dashboard

**OpenAgent** — autonomous AI programming: humans make the important decisions
while coding agents run unattended.

You register your repos. From then on, agents work on them: each agent gets a throwaway
checkout of the repo, does its work, and hands the result off as a pull request. Your own
checkout is never touched.

```bash
npx @openagt/install   # starts at login, at http://localhost:4200, and puts `openagent` on the PATH

cd ~/code/my-repo
openagent              # adds the repository to the dashboard's projects, and opens its page
```

This package is OpenAgent as it ships: the packages it runs, listed in `src/distribution.ts` with
whose each is and which plugins start on, and the `openagent` command, which serves the dashboard
([`@openagt/ui`](../ui/README.md)) with them. A project installs none of them.

The core modules are always on. A plugin has an Enabled row each, switched in **Settings ›
Plugins**: `ask`, desktop notifications while the dashboard is open (**Settings ›
Notifications**) and Discover (tips on the Overview and on their own page) start on, every other plugin starts off (the command this computer runs when a
run needs you, typed in **Settings › Notification command**, the tickets, the queue, the logs, the browser, the scheduler,
Discord, the commands that move a ticket to work, a mermaid block drawn as its diagram, the rail's
"Report a bug" press, which posts a picture or a video of the dashboard as an issue on openagt/openagent, GitHub
Actions, which "Run on" then offers beside this computer in a project whose repository has the
workflow it brings, and Claude Code on the web, which "Run on" then offers in a project on GitHub,
through the browser extension it brings, set up in **Settings › Claude web**). A run gets the skills of the core modules (github's on a GitHub project) and of the
plugins on in its project, linked into its checkout; nothing is written into the project.

The projects are [`@openagt/projects`](../projects/README.md)'s: the list, the project picker
above the launcher's box, **Remove project…** in a project's menu and its Settings, after which every module cleans
up what it left there, and **Settings › Repos**, the folders searched for repos.

## The command is four options and no verbs

```
openagent              Serve the dashboard in the foreground. Ctrl+C closes it; the
                       agents it started go on to their own end.

  --port <n>           Dashboard port (default: 4200).
  -h, --help           Show this help.
  -v, --version        Print the version.
  --uninstall          Take OpenAgent off this computer: everything `npx @openagt/install`
                       put on it, this command too.
```

Everything else is the dashboard. It is the product's user interface, and where an agent's
prompt, its coding agent and its model are chosen. There is no option that begins an agent:
the command cannot start one at all.

## How it works

OpenAgent runs no coding agent and makes no model call. A Start goes to **this computer's run
host**, the `run.host` of the modules OpenAgent is distributed with (#2394): `agent-driver`'s,
which spawns the run's own process in the project with the prompt and the person's picks. From
there the run belongs to that process. A distribution names its modules in one file, which the
dashboard hands down to every run it starts (`OPENAGENT_DISTRIBUTION`); the demo's adds a host
whose runs are scripted.

The launcher's branch menu above the box says which branch the agent starts from: the
project's main branch, fetched first; **My local branch**, the branch the project's folder is
on, with its commits that are not pushed (edits that are not committed are not carried); or
another of the branches origin has now, fetched first. The pick is saved per project. The local
pick names the branch, and another of origin's its full name (`refs/remotes/origin/<branch>`),
so the run can tell them apart; `@openagt/git-branches`, whose menu it is, fetches it before it
makes the run's branch. The menu is shown for a project with a remote whose folder is on a branch.

A run started from another branch origin has opens its pull request into that branch, unless the
gear's **Pull request into** line (`@openagt/github`) says main. Otherwise the pull request goes to
main.

A session with no project may have repos as context, ticked in **Repos** under the box
(`@openagt/git-branches`), which copies each into the session's folder; **Context** beside it holds
the files the next message goes with.

The gear's menu under the box starts with the modules' lines. **Profile** (`@openagt/profiles`)
picks the profile of every next run on this computer: a name and a saved set of run options, kept with
the person and edited in Settings › Agent profiles, whose editor draws every module's control of the box.
`agent-driver` puts the run on it where the run's options name none, and the record keeps it.
**Skills** (`@openagt/skills`) picks, for this run alone, which skills it gets: the plugins on in the
project, each ticked, tickable off, and which of the project's own skills stay in its checkout, both
as the profile has them until a pick there. The picks are the run's options (`plugins.without`,
`skills.project`): the run gets none of the skills or steps of a plugin it goes without, and the
project skills not picked are left out of its checkout with git's sparse checkout, nothing
committed. The record keeps them, and a resume goes on with them. **GitHub account**
(`@openagt/github`) picks the account every next run on this computer works as on GitHub, else the
one runs use (Accounts › Use for runs); a profile can name its own. The run works as it, and its
record keeps it.

Before a Start, the launcher asks the host's check, for the picked coding agent: its
`problems` (a coding agent not installed or logged out) are said in red and its `warnings` in
amber, each line naming its own fix.

A project's scheduler runs for as long as OpenAgent does wherever scheduled-agents is on: it
starts as OpenAgent starts, as the project is added and within a minute of the plugin being
switched on there, and stops as OpenAgent stops and as the project is removed, unless it was set
to keep running, and within a minute of the plugin being switched off.

A package's own settings are no hook. The scheduler's are the scheduler package's own part of
the dashboard: its Automations page holds a switch, a pace, a number of agents at once and a
publish pick per scheduled command. That part reads them through the package's server part, as
`scheduler status` says them, and saves them with `scheduler switch`, `pace`, `agents`, `agent`,
`model` and `publish`. Where the runs it starts by itself stop is no setting of the scheduler's:
it asks the plugins on that limit them (`automation.limit`). One is usage-limit, in beta and
off until switched on in Settings › Plugins: one line for every account of the computer, an offset
from each account's pace through its week, which its Settings entry and the handle on the
Overview's usage card move. Without it a run takes the first account not at its limit.

Designs (`@openagt/designs`), in beta too, is a project's plugin, off until switched on in
its Plugins tab. It keeps the mocks agents make in the project's data on this computer, beside its
tickets, never in the repository: `designs/<date>_<slug>/`, one HTML file per board and
`design.json`, written with its `designs` command, so everyone on this OpenAgent sees the same
ones as they are written. It adds the Designs page, a design open on a canvas with pan and zoom
(each board in a sandboxed frame), a Designs tab beside a session's chat, live as its agent
writes, and a card in the chat under the step that put a design (`chat.call`). Once built, the
pull request's body links to the design, with a picture of the board picked that GitHub keeps.

The dashboard is a **projection of the agent's own files**. The agent's tool keeps the
agent's card (`<id>.json`) and diary (`<id>.jsonl`) under `.openagent/` in the agent's
checkout, and copies both into the project's data in `~/.openagent` when the agent ends.
Everything the dashboard shows — live, and months later — comes from those two files, read
through this computer's run host (`agent-driver`'s), which merges a working run's card over its
record and streams its diary.

Steering goes back the same way, never over a channel:

- **What you say to a working agent** becomes a line in its `inbox.jsonl`, which the agent's
  tool reads while the agent works: the agent reads it at its next step, or, sent with ⌘Enter,
  when its turn ends.
- **What you say to an agent that has ended** — your words, or your answer to the question it
  stopped on — goes to the run's host, which continues that same agent.
- **Stop** is a signal to the process the agent's card names: the agent ends its turn where it is,
  and a message continues it.

So a working agent and a finished one render identically, and an agent on another machine
needs only its lines carried home.

- **One daemon per machine.** Running the CLI in any registered repo finds it. It serves
  the dashboard, runs each project's hooks, and runs the background work — the cloud sweeps.
- **An agent is one task being worked**, in its own checkout on its own branch. You can watch
  it, answer its questions, and say more to it — or not be there at all.
- **What you can ask for is your project's own commands**: its skills, read from
  `.claude/skills/` and `.agents/skills/`, plus free text and the prompts you save.
  OpenAgent ships no prompt text.
- **Work leaves as a pull request**, opened by the agent itself. An agent that committed
  nothing publishes nothing.

## Layout

- `src/distribution.ts` — the modules OpenAgent runs, a package or a module each, handed down to
  every process the dashboard starts.
- `src/bin.ts` — `openagent`: `@openagt/ui`'s command, serving them.

The dashboard itself, its server and its command are [`@openagt/ui`](../ui/README.md).

## Status

Pre-release, published from the `0.x` line (see Releasing). There are no users to keep compatible,
so the code prefers being clean over being backward-compatible.

## Releasing

After each CI run on a push to `main`, passed or not, the newest commit of `main` that CI passed is
published to npm, when it is newer than the last release
([`release.yml`](../../.github/workflows/release.yml),
[`scripts/release.mjs`](../../scripts/release.mjs)). So neither a burst of merges nor a red head of
`main` holds npm back. One release runs at a time, and publishes every public package of the workspace,
all at one version, the patch after this package's latest on npm (0.69.0, then 0.69.1, …), tagged
`v<version>`. npm lists a new version a few minutes after it is published, and how many minutes differs
from package to package. So `@openagt/install` and then this package are published last, each only once
npm lists everything it depends on. That way an install never meets a version npm does not list yet. When
nothing a package ships changed since the last release, nothing is published. A higher version committed
in this package's `package.json` is taken as is: that is how the minor moves. Running the workflow by
hand (Actions → Release → Run workflow) releases the newest commit of `main` that CI passed even when
nothing changed since the last release.

Each package's `gitHead` on npm (`pnpm view @openagt/dashboard gitHead`) is the commit it was released
from, and the next release reads it there. The tag is only for people, and can be missing: GitHub
refuses it when the commit released has other workflows (`.github/workflows/`) than the head of `main`.

A release that fails opens the issue "Release to npm fails", which says why
([`scripts/release-report.mjs`](../../scripts/release-report.mjs)). While it is open, the runs that fail
after it update it, and the next release that passes closes it.

No token: npm trusts `release.yml`, by its file name, to publish each package (npm's trusted
publishing). npm trusts a workflow only for a package that is on npm already, so a package new to npm is
connected once by a maintainer with publish rights on `@openagt`, logged in to npm (`npm login`):

```sh
pnpm release:init
```

It publishes a placeholder of each package not on npm yet, connects every package not connected yet
(`npm trust github`), then runs the release, which must use each new connection within 2 days or npm
drops it, and checks that the release published every package. npm asks for 2FA once and offers to skip
it for the next 5 minutes: accept, and the run asks for nothing more. Run again, it does only what is
left. Until then, a release fails before publishing anything, and the issue "Release to npm fails" names
the packages to connect.
