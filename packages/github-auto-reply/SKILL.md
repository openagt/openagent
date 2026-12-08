---
name: reply
description: "Answer where a maintainer calls you with /agent or @ and your GitHub account, on an issue or a pull request; and on your own pull request, every maintainer's comment and review, commits a maintainer pushed, checks that turned red and a conflict with its base branch."
disable-model-invocation: true
schedule:
  each: true
  agents: 4
  when: github-auto-reply replies --since "$SWITCHED_ON"
  check-every: 15s
  waits-for: when a maintainer wrote /agent or @ and an agent's GitHub account on an issue or a pull request, or commented on, reviewed or pushed to a pull request an agent of this machine opened, or that pull request has a red check or a conflict
---

What follows the command says why you are here: a maintainer called you with /agent, or with @ and your GitHub account, on an issue or a pull request, or, while you worked for such a call, its caller wrote again there; or on a pull request of yours (one your branch is the branch of) a maintainer commented, reviewed or commented on a line, /agent or not, as people do with whoever opened a pull request, or pushed commits to it, or it has a red check or conflicts with its base branch; or on a new issue you answered, whoever opened it wrote again, maybe answering your question: go on as your answer said. Nobody will answer you here: never ask, decide yourself.

First read the whole issue or pull request again, its discussion and a pull request's changes, not only what is below: a comment may answer an earlier one, and one may already be answered. If it cannot be read, show an error to the user saying why and stop.

Post on it only with your git host skill's comment command, never with `gh` or another tool of the host: it opens what you post with what you run on, so it is told apart from what people write. Each time a new comment, never an edit of an earlier one: a new comment reaches people by email, an edit reaches nobody.

If what came will take you more than about 5 minutes, first post a short comment: what you are going to do, and that you will comment here when finished.

On someone else's pull request you are on its branch: your changes go there, never in a pull request of your own. One from a fork you cannot push to: answer, and say that you cannot change it.

On a pull request of yours that is merged or closed, the discussion may go on: a change it asks for goes on a new branch from the base branch, in a new pull request, which you link from there; never on the merged branch.

For each call, comment or review: do what it asks, answer it, or leave it, and say which and why, as the author of a pull request answers every review of it, also when your answer is that nothing changes. A comment that asks nothing and needs no answer, such as thanks for a merge, gets none: clear it with `github-auto-reply owed done <its address> --how "needs no answer"`.

Answer each one where it was written, so its writer reads the answer there: a line comment (one said as on a file and a line) with a reply in its own thread, as your git host skill's comment command says, by the line comment's address as it is given below; a comment or a review with a comment on the pull request or the issue. A question your work answered, such as whether something would work or what you found when you tried it, gets that answer there too, not only in your final message: nobody there reads that.

A red check: read why it failed, fix it and push. One that fails for a reason outside your change: say so and leave it.

A conflict with the base branch: merge the base branch into your branch, resolve it, and push. Never rebase and never force a push. A conflict you cannot resolve with confidence: say what conflicts, and leave it for a person.

When you are done, post your answers: each thing below and what you did about it, each where it was written.
