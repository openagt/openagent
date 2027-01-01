---
name: branches
description: Where your work goes (a branch named agent-<name>), how to name it, what must be true before you finish, and how to push it when you are asked to.
---

# Branch management

Your work goes on a branch named `agent-<name>`, unless whoever started you continued you on another, or had you work in the project's own folder (`"projectFolder": true`, below). It stays on this computer until you are asked to push it.

## The command

Run the `branches` command, which is on your PATH, inside your copy of the project, the folder you were started in: run it as `branches`, never through `npx` (it is not on npm). `status`, `name` and `push` (with no flag) are yours; the rest are the caller's.

## Where you are

```
branches status
```

It prints JSON; `branch` is the branch you are on.

**`"projectFolder": true`.** You work in the project's own folder, as the person has it open: on the branch they have out, beside changes of theirs that are not committed. This goes over everything below:

- Stay on that branch: create none and name none, whatever it is called.
- Commit, push or open a pull request only when a message asks for it, and commit only what you changed. When asked for a pull request while on the project's main branch, create a branch first (`git switch -c agent-<name>`), and say that you left the folder on it.
- Never `git stash`, `git reset --hard`, `git restore`, `git checkout -- <file>` or `git clean` what you did not write: it may be the person's only copy.
- Before you finish, `"clean": false` is fine: your changes stay uncommitted, for the person to look at.

**A branch starting with `agent-`.** Your copy of the project is your whole workspace: read and write only there, and in the other repositories you bring into your session (below). Dependency files and skill folders are links to the user's copies: never edit them. If something you need is outside your copy, say so and stop.

Before your first change, name the session with `[a-z0-9-]+`, starting with a letter or digit, saying what the work is, unless your branch already differs from `path`'s last segment: then it is named, keep it.

```
branches name <name>
```

It renames your branch to `agent-<name>` and prints it in `branch`: `agent-<name>-2`, `-3`, … when `<name>` was taken; a name outside `[a-z0-9-]+` is refused as `invalid-name`.

**Any other branch.** If your copy sits under `.branches/`, you were put on this branch on purpose: stay on it, do not name it. Otherwise you are in a plain clone on someone else's branch. Before your first change, create your own and switch to it, `<name>` as above (another if it exists, locally or on origin):

```
git switch -c agent-<name>
```

From then on, work as on an `agent-` branch; nothing in a plain clone is a link.

## Another repository

When the work needs a repository other than the project, bring it into your session, never clone it into `/tmp` or anywhere else: OpenAgent shows your session's work and pull requests only from your copy and your session's folder. One of the person's projects you were handed: `branches add <project>`. Any other: clone it into your session's folder (`sessionFolder` in `branches status`), under the repository's name, and work there on a branch of your own, `agent-<name>`.

## Scratch files

Files you need only while you work (test inputs, downloads, probe scripts, logs, screenshots, a draft) go in `$TMPDIR`, never in `/tmp` and never in your copy of the project: `$TMPDIR` is your session's own scratch folder, outside your copy, and what you start gets it too (`mktemp`, a tool's temporary files). It goes when your copy does or when the session is deleted. Delete there what nobody will use once you are done, and name what you keep in your reply. `TMPDIR` unset means OpenAgent did not start you, and you have no scratch folder.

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

It merges your branch into the main branch, in the project's own folder. A conflict changes nothing and names the files in `files`: say so and stop. Your copy and your branch stay.
