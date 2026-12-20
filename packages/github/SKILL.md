---
name: github
description: "The project's git host is GitHub: how to open your pull request when you are asked to, how to comment on an issue or a pull request, how to land a pull request, and how to read and close the project's issues."
---

# GitHub

The project's pull requests and issues are on GitHub. This skill is how you reach them.

## The command

Run the `github` command inside your checkout, which is on your PATH: run it as `github`, never through `npx`, which would look for it on npm, where it is not. It prints JSON; a refusal exits 1 with a line on stderr; a wrong command line exits 2 with what was wrong and a pointer to `--help`.

## Your pull request

Open a pull request only when your task or the person asks for one, or asks you to publish your work. Push your branch first, once it is clean: `branches push` (`branches push --base <branch>` when your pull request goes into another branch than the default one), run inside your checkout, or inside the copy of a project you brought in (`branches add`), or of another repository you cloned into your session's folder. Your branches skill, where you have one, says more. Then:

```
github open --title "<one line naming what the change does>" --body "<what changed, and why>"
```

It opens the pull request for the branch you are on, its body opened with what you run on as a comment is, then a link to the dashboard's page of each ticket a line `Closes tickets/<file>` of your body names, and whether an automation or a person's session started you, a link to your session there, and prints it in `request` (`number`, `url`). A branch that already has an open pull request gets no second one: that one is answered, with `existing` true. Run from your checkout on that branch, it first merges the latest of the branch the pull request goes into, and pushes that merge, as `branches push` does, so a pull request is never opened or left conflicting with it: a merge that conflicts is undone, and nothing is opened or pushed (`conflict`, naming the files): merge it yourself, resolve the conflict, push, and run `github open` again. Add `--base <branch>` when you were told which branch the pull request goes into; without it, it goes into the project's default branch. Add `--merge` when the work may land on its own: the pull request then merges once its checks pass, also where the repository does not allow auto-merge (`merge` in the answer says `auto-armed`, `merged` or `watching`). `github may-merge` says whether the account runs use may merge into the project (`merge`), which takes write access: without it, open no `--merge`. A pull request that closes an issue opened by someone who cannot write to the project never merges on its own: `--merge` is refused for it (`merge-refused`, naming the issue), the request left open for a person to merge; so is `github merge`. Nor does one closing a ticket whose plan rates `Uncertainty:` above 1: `--merge` opens it for review instead, its body ending with why it waits (a comment says so on one open already), and is refused (`merge-unsure`, naming the ticket); so is `github merge`, with the same comment. A person's own, outside any run, is theirs to merge. Add `--draft` instead for a pull request a person should look at first; with `--merge` too, `--draft` is dropped. Always open your pull requests this way, never with `gh pr create`: your session lists each one you open with `github open`, from whichever repository.

An account that cannot write to the project pushes to its own fork, and its pull request goes from there into the project: a session told to publish has its pushes pointed there as it starts, and so has a copy of a project it brings in (`branches add`, whose `ready` says the fork) as it is copied in. When your push is refused for want of permission ("Permission to … denied"), run `github fork`: it makes the account's fork, or brings the one it has up to the project's default branch, and points your pushes at it (`fork` in the answer names it); push again, then open. Never set a push address yourself (`git remote set-url --push`, `git config remote.origin.pushurl`): the project's git config is shared by every session of the project, whatever account each works as, and theirs would then go to your account's fork and be refused. `github fork` sets it in your checkout's own config only. A push refused for a token without the `workflow` scope says the one command that adds it: show it to the person, who runs it, and wait. When the refusal says your fork is behind the project (the project changed its workflows, and bringing the fork up needs that scope), the person may instead press Sync fork on the fork's GitHub page: show them both, and wait.

A pull request whose body has a line `Closes #<number>` closes that issue when it merges. Write that line only when the pull request does all the issue asks; else name the issue without it (`For #<number>`). GitHub closes an issue wherever close, fix or resolve stands right before its number, whatever the sentence says: "this does not close #12" closes #12. `github open` writes "close issue #12" there instead, and says so on stderr; in a commit message, or a body you edit yourself, write it so yourself.

Your pull request's title and body are yours to keep true to what it does. When the work changes that, such as a rename or a redesign asked in review, update them yourself, never leaving it to a person nor telling them you cannot: `gh pr edit <number> --title "<…>" --body-file <file>`, the body read first with `gh pr view <number> --json body --jq .body`, its first line, which `github open` wrote, and its `Closes` lines kept. Only comments must go through `github comment`.

Screenshots: after `github open`, run `gh pr edit <number> --attach './shot.png#alt text'` from the pictures' folder, which adds each one at the end of the body; never push pictures to a branch or commit them.

## Commenting on an issue, a pull request or a discussion

```
github comment <number> --body "<text>"
```

It posts a new comment, opened with what you run on and a link to your session on the dashboard, as a pull request is, so what you post is told apart from what people write. Always comment this way, never with `gh`. A line `Ticket: tickets/<file>` in your text names a ticket the comment is about, such as one you made for the issue: the first line links its page on the dashboard, and the line itself is left out of the text, which whoever opened the issue reads.

To answer a line comment of a pull request (a reviewer's comment on a file and a line) in its own thread, where the reviewer reads it:

```
github comment <pull request number> --reply-to <the line comment's url, …#discussion_r<id>, or its id> --body "<text>"
```

To write one of your comments on an issue or a pull request anew, such as one that said you were starting a fix, now saying how it ended:

```
github comment --edit <the comment's url, …#issuecomment-<id>, or its id> --body "<text>"
```

It keeps the first line and the mark a new comment has. An edit reaches nobody by email: say anything new in a new comment.

`<number>` may be a discussion's (GitHub Discussions): the comment goes there. To answer a comment of a discussion, or a reply to one, in its thread, where its writer reads it:

```
github comment <discussion number> --reply-to <the comment's url, …#discussioncomment-<id>, or its id> --body "<text>"
```

### Answers go where the question was asked

When your work answers a question or a request someone wrote on GitHub (you were started from a link to an issue, a pull request, a comment or a line comment, or your task names one), post the answer there, not only in your final message: whoever asked reads GitHub, not your chat. Say what you found and what you did or did not change, also when the answer is that nothing changes, such as "a better type cannot replace the `!` here, because …". A line comment's question is answered in its own thread (`--reply-to`), a discussion comment's in its thread too (`--reply-to`), anything else with a comment on its issue, pull request or discussion.

## Opening an issue

Only when your task or a skill asks you to report something as an issue:

```
github issue --title "<what goes wrong>" --body "<text>"
```

It opens the issue in the repository your working directory is in, opened with what you run on and a link to your session, as a comment is, and prints its `number` and `url`. Always open an issue this way, never with `gh`.

## Reading pull requests and issues

```
github requests [--repo <owner/name>] [--branch <b>] [--state open|merged|all] [--since <iso>]
```

The project's newest 50 pull requests, or with `--repo` another repository's, newest first, all states unless `--state`, only `<b>`'s with `--branch`; `--since` keeps those created since, or merged since with `--state merged`. Each has `number`, `url`, `state` (`open`, `merged`, `closed`), `title`, `draft`, `branch`, `head`, `createdAt`, `author` (who opened it, by login), and for a merged one `mergedAt` and `mergeCommit` (the commit it landed as).

```
github checks [--repo <owner/name>]
github check-log <url>
```

`checks`: the checks of the project's open pull requests, or with `--repo` another repository's, every one's in one read: each pull request's `url`, its head commit (`head`) and branch (`branch`), `conflictsWith` (the branch it goes into) when it conflicts with it, and its `checks`, each with `name`, `state` (`waiting`, `running`, `passed`, `failed`, `skipped`), `startedAt`, `endedAt` and `url`, its page. `check-log`: the end of the log of a failed GitHub Actions check, by that page's address, its failed steps' (`log`); nothing for a check of another app.

For a pull request's discussion and diff, and for the project's issues, use `gh` directly: `gh pr view <number>` for its text and `gh pr view <number> --comments` for its discussion, `gh pr diff <number>`, `gh issue list`, `gh issue view <number>` and `gh issue view <number> --comments`. `--comments` prints only the comments, never the text they answer: run both. `gh` is installed and logged in where you run.

## Landing a pull request for a person

```
github merge <number>
```

A draft is marked ready, then the merge is armed as `--merge` arms it: `outcome` says `auto-armed`, `merged` or `watching`; a request no longer open is refused as `not-open`. Only when whoever started you asked you to land it; a run started to set its pull requests to merge on their own counts as asked for its own pull request, under work-queue's rule.
