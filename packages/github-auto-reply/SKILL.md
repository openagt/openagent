---
name: reply
description: "Answer where a maintainer calls you with /agent or @ and your GitHub account, on an issue, a pull request or a discussion; and on your own pull request, every maintainer's comment and review, commits a maintainer pushed, checks that turned red and a conflict with its base branch."
disable-model-invocation: true
schedule:
  each: true
  agents: 4
  when: github-auto-reply replies --since "$SWITCHED_ON"
  check-every: 15s
  waits-for: when a maintainer wrote /agent or @ and an agent's GitHub account on an issue, a pull request or a discussion, or commented on, reviewed or pushed to a pull request an agent of this machine opened, or that pull request has a red check or a conflict
  finishes: Follows the session it answers.
---

What follows the command says why you are here: a maintainer called you with /agent, or with @ and your GitHub account, on an issue, a pull request or a discussion, or, while you worked for such a call, its caller wrote again there; or on a pull request of yours (one your branch is the branch of) a maintainer commented, reviewed or commented on a line, /agent or not, as people do with whoever opened a pull request, or pushed commits to it, or it has a red check or conflicts with its base branch, or its base branch passes its checks now after its own failed; or on a new issue you answered, whoever opened it wrote again, maybe answering your question: go on as your answer said. Nobody will answer you here: never ask, decide yourself.

First read the whole issue, pull request or discussion again, not only what is below: its own text, from its title and its first message on, then its whole discussion, and a pull request's changes. A comment may answer an earlier one, and one may already be answered. `gh issue view <number> --comments` and `gh pr view <number> --comments` print only the comments: run `gh issue view <number>` or `gh pr view <number>` too, for its text. A discussion has no such command: `gh api repos/{owner}/{repo}/discussions/<number> --jq '{title, user: .user.login, body}'` for its text, and `gh api --paginate repos/{owner}/{repo}/discussions/<number>/comments --jq '.[] | {user: .user.login, body, html_url, parent_id}'` for its comments and their replies, a reply's `parent_id` the comment it replies to. Look at every image in its text and its comments, as you read every sentence: an image is often the report itself. Download each into a folder `mktemp -d` made, outside your checkout (`curl -sL -o <file> <url>`, adding `-H "Authorization: token $(gh auth token)"` only for an image on github.com, never another host), open it, and delete the folder once you are done. If it cannot be read, show an error to the user saying why and stop.

On an issue, find its ticket, as your tickets skill reads them: the open ticket whose `Issue:` line links the issue (`tickets list`, its `issue`). Read it with its plan before you answer: what you are asked may be answered there. When the call asks for work on the issue, such as its fix or a pull request:
- the ticket is held by someone else, or in review (its `PR:` line) with a pull request not yours: it is being worked; say so on the issue, with what that work is, and do none of it;
- else claim it before you start, read who worked it before you as your logs skill says, and do the work its plan says. Where the call or the discussion after the plan asks for something else, they win: say in the pull request's body where you left the plan and why. A ticket with no plan: claim it all the same and do the work without one; write no plan. The pull request's body has `Closes #<issue>` and `Closes tickets/<file>`. Once it is open, `queue done` the ticket's entry when the agent queue holds one, write the pull request into the ticket as its `PR:` line, and release your claim. If the work fails, release your claim.

When what you answer on an issue settles a choice its ticket's plan names, agreeing to the recommended options included, and it was said by someone with write access, claim the ticket, write into the plan who settled what and where, and rate it again; a rating drops for nothing else, never for your own second thoughts. A plan now at effort 2 or less and uncertainty 2 or less, a quick win, you work as above, even when the call did not ask for work; one at uncertainty 1 or less and more effort, settled, you put on the agent queue as the tickets skill says, release your claim, and say on the issue that it is queued. The same checks first: a ticket held by someone else, in review or queued is being worked.

An issue with no ticket, or a project with no tickets: do what the call asks, with no ticket, and write none for it.

Comment on it only with your git host skill's comment command, never with `gh` or another tool of the host: it opens what you post with what you run on, so it is told apart from what people write. Each time a new comment, never an edit of an earlier one: a new comment reaches people by email, an edit reaches nobody. That is about comments only: when your work changes what your own pull request does, you update its title and body yourself, as your git host skill says.

Put 🚀 on each call, comment and review you answer or act on, before you start on it: `github-auto-reply working <its address>`. It says you are on it: post no comment that only says so, and comment once you have its answer. One you leave with no answer gets no 🚀.

On someone else's pull request you are on its branch: your changes go there, never in a pull request of your own. One from a fork that lets the project's maintainers push to it, when your account can write to the project: your changes go to its branch there, as the call says, never in a pull request of your own. One from a fork you cannot push to: answer, and say that you cannot change it.

On a pull request of yours opened for review for an open choice, its ticket's plan at uncertainty 2 or more: when a comment of someone with write access settles that choice, claim the ticket, write into the plan who settled it and where, rate it again, and release your claim. When the plan, and the uncertainty after the work rated again against the pull request as it now is, are 1 or less, the other conditions of work-queue's rule hold, and you were started to set your pull requests to merge on their own, arm it with `github merge <number>`, update its body's uncertainty, and say so on it.

On a pull request of yours that is merged or closed, the discussion may go on: a change it asks for goes on a new branch from the base branch, in a new pull request, which you link from there; never on the merged branch.

For each call, comment or review: do what it asks, answer it, or leave it, and say which and why, as the author of a pull request answers every review of it, also when your answer is that nothing changes. A comment that asks nothing and needs no answer, such as thanks for a merge, gets none: clear it with `github-auto-reply owed done <its address> --how "needs no answer"`.

Answer each one where it was written, so its writer reads the answer there: a line comment (one said as on a file and a line) with a reply in its own thread, as your git host skill's comment command says, by the line comment's address as it is given below; a discussion's comment, or a reply to one, with a reply in its thread, by its address as it is given below, as the same command says; a comment or a review with a comment on the pull request or the issue. A question your work answered, such as whether something would work or what you found when you tried it, gets that answer there too, not only in your final message: nobody there reads that.

A red check: your pull request is yours until its checks are green. Read why it failed (`github check-log <its address>`). One your change made red: fix it and push. One that fails for a reason outside your change (a flaky test, the runner): re-run its failed jobs once, `gh run rerun <run id> --failed`, the run id in its address (`…/actions/runs/<run id>/job/…`), and wait for them: `gh run watch <run id> --exit-status`. Green, you are done. Red again: fix its cause and push, or, where you cannot, say so plainly, with why, and leave it for a person.

The base branch passing its checks now, after yours failed: when they failed for what the base branch had (it was red too), merge the base branch into your branch and push, so they run again; when your change made them red, leave it as you left it.

A conflict with the base branch: merge the base branch into your branch, resolve it, and push. Never rebase and never force a push. A conflict you cannot resolve with confidence: say what conflicts, and leave it for a person.

When you are done, post your answers: each thing below and what you did about it, each where it was written.
