# @openagt/skills

The skills module of OpenAgent: which skills a run gets, the skills installed on the computer, and a
project's own skills.

What it brings:

- **A run's skills, linked where its coding agent works** (`./module`, the run's `SKILLS` step): the
  ones the run's modules give it (`run.skills`), every core module's and those of the plugins on in the
  project that the run does not go without; the skills installed on the computer that are on for the
  run; beside the project's own skills it keeps. A module's skill of a name, and the project's own,
  take the place of an installed one.
- **The skills installed on the computer** (#2847): a skill added once, from the address of its
  `SKILL.md` or its folder on GitHub (`…/blob/<branch>/<folder>/SKILL.md`, `…/tree/<branch>/<folder>`,
  or a repository that is one skill), or its `SKILL.md` pasted. Git fetches it with the computer's
  account at GitHub, so a private repository works: one commit, only the folder's files, no link, no
  `.git`, at most 200 files and 5 MB. It is kept in `~/.openagent-computer/skills/<name>`, the list in
  the computer's settings (`skills.installed`). Installing asks whether every agent gets it by default;
  a profile and a session turn each one on or off over that (`skills.installed` of the run's options).
  It stays as copied until Update fetches it again from its address; where the address names a commit
  (`…/tree/<commit>/<folder>`), Update fetches the folder from the repository's default branch, and
  keeps that branch's address from then on (#2920). An Update that brings the same files keeps the
  time the skill last changed. No installed skill takes the name of one of OpenAgent's own.
- **Where an installed skill's commit stands** (#2919): its place on the branch Update follows (`main`
  for the newest, `main~3`, `main~100+` past what is counted), read from GitHub with git and kept ten
  minutes, until an Update brings another commit. A tag is named by itself; a commit the branch does not
  hold, or a repository that cannot be read, leaves the commit's short hash.
- **The Skills line** of the gear's menu under the message box, after the profile's
  (`composer.control` at `setup`): the plugins on in the project, each ticked, tickable off (the run
  goes without it, none of its skills nor its steps); the installed skills, each ticked as it is on,
  tickable on and off; and which of the project's own skills the run keeps, all, none or each. It
  writes the run's `plugins.without`, `skills.installed` and `skills.project`, and counts what the run
  gets on the profile in force: the one the options name, else the one picked for every next run, else
  Default. In a session it says the run's picks; in a profile's editor it edits the profile's own.
- **The project's commands** in the message box's `/` menu and Commands menu (`composer.commands`):
  its own skills written to be run by a person, each said waiting while it is not on the branch runs
  start from.
- **Settings › Skills** (`/settings/skills`, among the person's and this computer's entries): "Add
  a skill", and under it the installed skills, each with where it came from and its commit, both linked,
  a check while that commit is its branch's newest, Update ("Update to main" while it is not), Remove and
  its "Every agent" switch. A project's own skills are not listed there (#2884), the Skills line lists them: an
  installed skill's row only names the projects that have their own of its name ("shop uses its own copy"),
  which their runs get instead, and which neither the switch nor Update changes.

What the dashboard reads and does is its server part's (`./server`).
