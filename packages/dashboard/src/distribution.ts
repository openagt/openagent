import type { DashboardDistribution } from '@openagt/ui/cli'

/**
 * The packages OpenAgent runs (#2394): its `openagent` command serves the dashboard with them
 * (`bin.ts`), and hands this file down to every process the dashboard starts, a run's own among
 * them, which loads each package's `./module` from here, resolved from this package's install.
 * The dashboard reads the rest of each package off it: its page and cards (`./dashboard`), its
 * commands, the kinds of data it provides.
 *
 * The modules these depend on run too, listed or not. A plugin's package is there only where its
 * Enabled row is on, a person's switch in Settings › Plugins: every plugin starts off but the ones
 * that say `on`.
 */
const DISTRIBUTION: DashboardDistribution = [
  // projects: the project picker, a project added and removed, a project's settings and
  // Settings › Repos. This computer's: the list of projects is.
  { package: '@openagt/projects' },
  // git-branches: a session's checkout and branch of its own, and its copies of repos, what they hold, and its next steps: commit, publish,
  // merge. Without it a session works in the project's own folder.
  { package: '@openagt/git-branches' },
  // github: OpenAgent's GitHub accounts, which git works as; its skill is in every run of a project on GitHub; a
  // session's pull requests, the ones that wait on the person, and Settings › Accounts.
  { package: '@openagt/github' },
  // skills: the skills a session gets, linked where it works; Settings › Skills, the skills installed on the
  // computer; and the message box's Skills line.
  { package: '@openagt/skills' },
  // sessions: the coding agents a run can be on (Claude Code and Codex, the CLIs on this computer),
  // their turns and the run's record, and their accounts: each agent's own login, and the ones
  // account-rotation adds beside it. This computer's: the accounts are its person's. And the pages of sessions, what is at work, and the agents' accounts, limits and updates.
  { package: '@openagt/sessions' },
  // scheduled-agents: the scheduler, which starts agents on a schedule, kept running wherever an automation is on, with
  // the Automations page and card; its skill is in every project's runs.
  { package: '@openagt/scheduled-agents' },
  // The Changes and Files panes.
  { package: '@openagt/ui-pane-changes' },
  { package: '@openagt/ui-pane-files' },
  // The prompts a person saved, theirs or a project's, which the message box loads.
  { package: '@openagt/saved-prompts' },
  // How a text in markdown looks, wherever the dashboard shows one.
  { package: '@openagt/ui-renderer-markdown' },
  // The Overview's "Waiting on human": what waits on the person, in every project.
  { package: '@openagt/ui-card-waiting' },
  // The person's name and picture, Settings › Profile.
  { package: '@openagt/user-info' },
  // The agent profiles: their page, the one picked for a session, and Default, what every session starts with.
  { package: '@openagt/profiles' },
  // safe, a beta plugin that starts off, kept per computer: Settings › Safe, Safe Mode,
  // the VM agents run in and the red bar across the top while something is critical (#2828). The
  // VM's set-up switches it on in the VM.
  { package: '@openagt/safe' },
  // notifications-command, a plugin that starts off: the person's command, run when a run on this
  // computer needs them.
  { package: '@openagt/notifications-command' },
  // notifications-browser, a plugin that starts on, kept per person: desktop notifications while
  // the dashboard is open in a browser that allows them.
  { package: '@openagt/notifications-browser', on: true },
  // discover, a plugin that starts on, kept per person: tips on what OpenAgent can do, on the
  // Overview and on a page.
  { package: '@openagt/discover', on: true },
  // report-bug, a plugin that starts off, kept per person: a "Report a bug" press on the rail, whose
  // panel posts a text and pictures or a video of the dashboard as an issue on openagt/openagent.
  { package: '@openagt/report-bug' },
  // ui-renderer-mermaid, a plugin that starts off, kept per person: a mermaid block drawn as its
  // diagram, a heavy library loaded only where there is one.
  { package: '@openagt/ui-renderer-mermaid' },
  // account-rotation, a plugin that starts on, kept per computer: the accounts a person adds beside each coding
  // agent's own login, the next free one taking over at a usage limit (#2930). Off, every session is on its coding
  // agent's own login.
  { package: '@openagt/account-rotation', on: true },
  // usage-limit, a beta plugin that starts off: where the runs automations start by
  // themselves stop, one line for every account of this computer, set in Settings › Usage limit. Off,
  // an automation takes an account until it is at its limit, as a person's run does.
  { package: '@openagt/usage-limit' },
  // cleanup, a plugin that starts on, kept per computer: once a day it deletes what old sessions installed
  // and built, and, once a person switches that on, their whole folders.
  { package: '@openagt/cleanup', on: true },
  // computer-resources, a plugin that starts on, kept per computer: how much of this computer its agents use, and
  // whether it is powerful enough for them, on the Overview and on a page.
  { package: '@openagt/computer-resources', on: true },
  // The plugins kept per project: ask and logs start on, the others once a person switches them on, in every project or in one.
  { package: '@openagt/ask', on: true },
  // logs: the sidebar's list of sessions and the Logs page, and the agents' look back at earlier runs.
  { package: '@openagt/logs', on: true },
  // tickets: the tickets and the agent queue they are worked from, with the Tickets and Queue pages.
  { package: '@openagt/tickets' },
  // designs, in beta: the mocks and designs agents make, kept in the project's data on this
  // computer, with the Designs page and a Designs tab beside a session.
  { package: '@openagt/designs' },
  { package: '@openagt/browser' },
  { package: '@openagt/discord' },
  { package: '@openagt/github-auto-reply' },
]

export default DISTRIBUTION
