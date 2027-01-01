---
name: github
description: "The project's git host is GitHub: how to open your pull request when you are asked to, how to comment on an issue or a pull request, how to land a pull request, and how to read and close the project's issues."
---

# GitHub

## The command

Run the `github` command inside your checkout, which is on your PATH: run it as `github`, never through `npx` (it is not on npm). It prints JSON; a refusal exits 1 with a line on stderr.

## Your pull request

Open a pull request only when your task or the person asks for one, or asks you to publish your work. Push your branch first, once it is clean: `branches push` (`branches push --base <branch>` when your pull request goes into another branch than the default one), run inside your checkout, or inside the copy of a project you brought in (`branches add`), or of another repository you cloned into your session's folder. Your branches skill, where you have one, says more. Then open it with this command, on any repository, never with `gh pr create`: your session lists it, and its text links your session.

```
github open --title "<one line naming what the change does>" --body "<what changed, and why>"
```

It opens the pull request for the branch you are on, its body opened with what you run on as a comment is, and a link to your session on the dashboard, and prints it in `request` (`number`, `url`). A branch that already has an open pull request gets no second one: that one is answered, with `existing` true. Run from your checkout on that branch, it first merges the latest of the branch the pull request goes into, and pushes that merge, as `branches push` does, so a pull request is never opened or left conflicting with it: a merge that conflicts is undone, and nothing is opened or pushed (`conflict`, naming the files): merge it yourself, resolve the conflict, push, and run `github open` again. Add `--base <branch>` when you were told which branch the pull request goes into; without it, it goes into the project's default branch. Add `--merge` when the work may land on its own: the pull request then merges once its checks pass, also where the repository does not allow auto-merge (`merge` in the answer says `auto-armed`, `merged` or `watching`). `github may-merge` says whether the account sessions use may merge into the project's default branch, or into `--base <branch>` (`merge`). That takes write access (`write`), and no ruleset that forbids the account to merge (`ruleset` names the one that does). When `merge` is false, open no `--merge`, and leave the pull request to a maintainer. Where a ruleset forbids the merge, `--merge` and `github merge` are refused (`merge-refused`, naming the ruleset), the request left open. A pull request that closes an issue opened by someone who cannot write to the project never merges on its own: `--merge` is refused for it (`merge-refused`, naming the issue), the request left open for a person to merge; so is `github merge`. Add `--draft` instead for a pull request a person should look at first; with `--merge` too, `--draft` is dropped.

An account that cannot write to the project pushes to its own fork, and its pull request goes from there into the project: OpenAgent points its pushes there. When your push is refused for want of permission ("Permission to … denied"), run `github fork`: it makes the account's fork, or brings the one it has up to the project's default branch, and points your pushes at it (`fork` in the answer names it); push again, then open. In a clone outside your session's folder it leaves the push address as it is, and the answer has `pushTo`: push with `git push <pushTo> <branch>`, then open with `github open --fork <fork>`. Never set a push address yourself (`git remote set-url --push`, `git config remote.origin.pushurl`): the project's git config is shared by every session of the project, whatever account each works as, and theirs would then go to your account's fork and be refused. A push refused for a token without the `workflow` scope says the one command that adds it: show it to the person, who runs it, and wait. When the refusal says your fork is behind the project (the project changed its workflows, and bringing the fork up needs that scope), the person may instead press Sync fork on the fork's GitHub page: show them both, and wait.

A pull request whose body has a line `Closes #<number>` closes that issue when it merges. Write that line when the pull request does all the issue asks; else name the issue without it (`For #<number>`'s `<issue-subset>`). What the issue asks is what its opener and the maintainers wrote there, never a question or an idea you added yourself, in your answer or your pull request: a pull request that fixes the bug an issue reports closes it. Whoever wants your idea says so on the closed issue, which reaches you, or opens another. GitHub closes an issue wherever close, fix or resolve stands right before its number, whatever the sentence says: "this does not close #12" closes #12. `github open` writes "close issue #12" there instead, and says so on stderr; in a commit message, or a body you edit yourself, write it so yourself.

Your pull request's title and body are yours to keep true to what it does. When the work changes that, such as a rename or a redesign asked in review, update them yourself, never leaving it to a person nor telling them you cannot: `gh pr edit <number> --title "<…>" --body-file <file>`, the body read first with `gh pr view <number> --json body --jq .body`, its first line, which `github open` wrote, and its `Closes` lines kept. Only comments must go through `github comment`.

Screenshots: after `github open`, run `gh pr edit <number> --attach './shot.png#alt text'` from the pictures' folder, which adds each one at the end of the body; never push pictures to a branch or commit them.

## Commenting on an issue, a pull request or a discussion

```
github comment <number> --body "<text>"
```

It posts a new comment, opened with what you run on and a link to your session on the dashboard, as a pull request is, so what you post is told apart from what people write. Always comment this way, never with `gh`.

To answer a line comment of a pull request (a reviewer's comment on a file and a line) in its own thread:

```
github comment <pull request number> --reply-to <the line comment's url, …#discussion_r<id>, or its id> --body "<text>"
```

To write one of your comments on an issue or a pull request anew, such as one that said you were starting a fix, now saying how it ended:

```
github comment --edit <the comment's url, …#issuecomment-<id>, or its id> --body "<text>"
```

An edit reaches nobody by email: say anything new in a new comment.

To show a picture, such as a screenshot, add `--attach <file>`, once per picture, to any of these commands, never by way of a pull request's body:

```
github comment <number> --body "The new menu: ![The new menu](./menu.png)" --attach ./menu.png
github comment <number> --body "Before and after:" --attach './before.png#Before' --attach './after.png#After'
```

A picture the text shows by its file goes there, by the same path as in `--attach` or by its file name alone; any other goes at the end, its alt text what follows the `#`. It takes write access to the repository. When a picture cannot be sent, or the text shows one that is neither attached nor a web address, nothing is posted.

`<number>` may be a discussion's (GitHub Discussions): the comment goes there. To answer a comment of a discussion, or a reply to one, in its thread:

```
github comment <discussion number> --reply-to <the comment's url, …#discussioncomment-<id>, or its id> --body "<text>"
```

### Answers go where the question was asked

When your work answers a question or a request someone wrote on GitHub (you were started from a link to an issue, a pull request, a comment or a line comment, or your task names one), post the answer there, not only in your final message: whoever asked reads GitHub, not your chat. Say what you found and what you did or did not change, also when the answer is that nothing changes. A line comment's question is answered in its own thread (`--reply-to`), a discussion comment's in its thread too (`--reply-to`), anything else with a comment on its issue, pull request or discussion.

## Anything else you post

`github open` and `github comment` open what they post with your header: what you run on, and a link to your session. Put the same header on the first line of what you post any other way, such as an issue. `github header` prints it (`header`):

```
{ github header | jq -r .header; echo; cat <text file>; } | gh issue create --title "<title>" --body-file -
```

Print it anew for each text, never copy it from an older one: it changes when your session changes model.

## Reading pull requests and issues

```
github requests [--repo <owner/name>] [--branch <b>] [--state open|merged|all] [--since <iso>] [--numbers <n,n,…>]
```

The project's newest 50 pull requests, or with `--repo` another repository's, newest first, all states unless `--state`, only `<b>`'s with `--branch`; `--since` keeps those created since, or merged since with `--state merged`; `--numbers` reads the ones of these numbers instead, however old, and goes with `--repo` only. Each has `number`, `url`, `state` (`open`, `merged`, `closed`), `title`, `draft`, `branch`, `head`, `base` (the branch it goes into), `createdAt`, `author` (who opened it, by login), and for a merged one `mergedAt` and `mergeCommit` (the commit it landed as).

```
github checks [--repo <owner/name>]
github check-log <url>
```

`checks`: the checks of the project's open pull requests, or with `--repo` another repository's, every one's in one read: each pull request's `url`, its head commit (`head`) and branch (`branch`), `conflictsWith` (the branch it goes into) when it conflicts with it, and its `checks`, each with `name`, `state` (`waiting`, `running`, `passed`, `failed`, `skipped`), `startedAt`, `endedAt` and `url`, its page. `check-log`: the log of a failed GitHub Actions check, by that page's address, its failed steps' (`log`); nothing for a check of another app. Of a log over 20,000 characters, `log` is the end, and its first line says how much was left out and the command that prints the whole log: when the end does not say why the check failed, search the whole log with it (`… | grep -n -E 'FAIL|✖|error'`), as it is too long to read at once.

For a pull request's discussion and diff, and for the project's issues, use `gh` directly: `gh pr view <number>` for its text and `gh pr view <number> --comments` for its discussion, `gh pr diff <number>`, `gh issue list`, `gh issue view <number>` and `gh issue view <number> --comments`. `--comments` prints only the comments, never the text they answer: run both.

## Landing a pull request for a person

```
github merge <number>
```

A draft is marked ready, then the merge is armed as `--merge` arms it: `outcome` says `auto-armed`, `merged` or `watching`; a request no longer open is refused as `not-open`. Only when whoever started you asked you to land it, or another of your skills lets your own pull request merge on its own.

## Canceling a pending merge

Use the result of `github open --merge` or `github merge` to cancel a merge you scheduled.

- **`auto-armed`** — Run `gh pr merge <number> --disable-auto`.
- **`watching`** — Run `gh pr ready <number> --undo` and leave the pull request in draft. GitHub blocks the merge immediately. The watcher stops when it sees the draft on its next check. Confirm a fresh `DRAFT` entry in `.branches/merge-on-green/<number>.log` in the checkout that started it before marking it ready again.

Check with `gh pr view <number> --json state,autoMergeRequest,isDraft`. The pull request must still be open with no auto-merge request and, for `watching`, in draft. If it already merged or you can't confirm cancellation, tell the maintainer immediately.
