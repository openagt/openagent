---
name: branches
description: Where your work goes (a branch named agent-<name>), how to name it, what must be true before you finish, and how to push it when you are asked to.
---

# Branch management

Your work goes on a branch named `agent-<name>`, unless whoever started you continued you on another. It stays on this machine until you are asked to push it.

## The command

Run the `branches` command inside your checkout, which is on your PATH: run it as `branches`, never through `npx`, which would look for it on npm, where it is not. `status`, `name` and `push` (with no flag) are yours; the rest are the caller's.

## Where you are

```
branches status
```

It prints JSON; `branch` is the branch you are on.

**A branch starting with `agent-`.** Its checkout is your whole workspace: read and write only there, and in the other repositories you bring into your session (below). Dependency files and skill folders are links to the user's copies: never edit them. If something you need is outside your checkout, say so and stop.

Before your first change, name the session with `[a-z0-9-]+`, starting with a letter or digit, saying what the work is, unless your branch already differs from `path`'s last segment: then it is named, keep it.

```
branches name <name>
```

It renames your branch to `agent-<name>` and prints it in `branch`: `agent-<name>-2`, `-3`, … when `<name>` was taken; a name outside `[a-z0-9-]+` is refused as `invalid-name`.

**Any other branch.** If the checkout sits under `.branches/`, you were put on this branch on purpose: stay on it, do not name it. Otherwise you are in a plain clone on someone else's branch. Before your first change, create your own and switch to it, `<name>` as above (another if it exists, locally or on origin):

```
git switch -c agent-<name>
```

From then on, work as on an `agent-` branch; nothing in a plain clone is a link.

## Another repository

When the work needs a repository other than the project, such as a neighbouring one the project goes with, bring it into your session, never clone it into `/tmp` or anywhere else: OpenAgent shows your session's work and pull requests only from your checkout and your session's folder. One of the person's projects you were handed: `branches add <project>`. Any other: clone it into your session's folder (`sessionFolder` in `branches status`), under the repository's name, and work there on a branch of your own, `agent-<name>`.

## Scratch files

Files you need only while you work (test inputs, downloads, probe scripts, logs, screenshots, a draft) go in `$TMPDIR`, never in `/tmp` and never in your checkout: it is your session's own scratch folder, `tmp/` in your session's folder, beside your checkout, and what you start gets it too (`mktemp`, a tool's temporary files). The person sees it as Scratch in the session's Files pane, with the disk it takes, and it goes when your checkout does (when something you left running still uses it, a server serving files from it, once that stops) or when the session is deleted. Make a folder in it per task when you like; delete there what nobody will use once you are done, and name what you keep in your reply. `TMPDIR` unset means OpenAgent did not start you, and you have no scratch folder.

## Commit as you go

Nothing is committed for you.

## Before you finish

```
branches status
```

It must report `"clean": true`. `clean` is false while anything is uncommitted or untracked: commit or delete what you added; if what remains is not yours, say so and finish.

## Push

Only when your task or the person asks you to push or publish your work, and once clean:

```
branches push
```

It pushes your branch to origin and prints it in `branch`. `clean` false is refused as `dirty`: commit or delete first.

Before it pushes, it merges origin's latest default branch into your branch, so your pull request never goes out conflicting with it: `merged` names the branch when that brought anything. When your pull request goes into another branch, name it: `branches push --base <branch>`. A merge that conflicts is undone and nothing is pushed: it is refused as `conflict`, naming the files in `files`. Then merge it yourself (`git merge origin/<branch>`), resolve the conflict, commit, check your work again, and push.

## Merge

Only when the person asks you to merge your work into the project's main branch, and once clean:

```
branches merge <your branch>
```

It merges your branch into the main branch, in the project's own folder. A conflict changes nothing and names the files in `files`: say so and stop. Your checkout and your branch stay.
