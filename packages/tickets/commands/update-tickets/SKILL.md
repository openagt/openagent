---
name: update-tickets
description: Bring the project's tickets up to date with its issue tracker and its merged pull requests, and queue the work of the plain quick wins among the new issues, unattended.
disable-model-invocation: true
schedule:
  every: 5m
  waits-for: when an issue no answer-issue run is answering changed, open or with an open ticket, or a pull request that closes an open ticket merged since the last import, or nothing was imported yet
  when: |-
    meta=$(tickets meta) || exit; since=$(printf '%s\n' "$meta" | jq -r .lastImportedAt)
    issues=$(gh issue list --state all --limit 100 --json number,title,url,state --search "updated:>=$since") || exit
    merged=$(gh pr list --state merged --limit 100 --json number,title,url,body,mergedBy --search "merged:>=$since") || exit
    open=$(tickets list) || exit
    answering=$(if command -v github-auto-reply >/dev/null; then github-auto-reply answering; else echo '[]'; fi) || exit
    printf '%s\n' "$issues" | jq -r --argjson answering "$answering" --argjson open "$open" '.[] | select(.url as $url | $answering | all(.for != $url)) | select(.state == "OPEN" or ((.url | ascii_downcase) as $url | $open | any((.issue.url // "" | ascii_downcase) == $url))) | "An issue changed: #\(.number), \"\(.title)\" (\(.url))."'
    printf '%s\n' "$merged" | jq -r --argjson open "$open" '.[] | [.body | scan("(?m)^Closes tickets/(\\S+)") | .[0] | select(. as $f | $open | any(.file == $f))] as $files | select($files | length > 0) | "A pull request merged: #\(.number), \"\(.title)\" (\(.url))\(if .mergedBy.login then ", merged by @\(.mergedBy.login)" else "" end).", ($files[] as $f | "- It closes the ticket \"\(first($open[] | select(.file == $f) | .title))\" (tickets/\($f)).")'
    printf '%s\n' "$meta" | jq -r 'select(.lastImportedAt == null) | "Nothing was imported yet: this is the first import."'
---

Bring the tickets up to date with the project's issue tracker and its merged pull requests. Nobody will answer you: never ask, decide yourself.

1. Note the current UTC time to the second, like `2026-09-26T12:25:28Z`, before you fetch anything: it is the import time you record at the end.
2. If this project has no ticketing system, or the tracker cannot be reached, or you are not logged in to it, show an error to the user saying which and stop. Read when the tickets last caught up with the tracker. If there is no such time and no tickets at all, this is a first import: bring every open issue across, one ticket each, its `Issue:` line linking the issue, then go to step 5. If there are tickets but no such time, they were written here and never imported: this is a first update, and in steps 3 and 4 "since that time" means since ever. Before you write anything, match what you fetch to the tickets already there, so none is made twice: an issue is a ticket's when the ticket's `Issue:` line links it, else when the two have the same title or plainly name the same work, and a ticket matched by its title gets the `Issue:` line linking its issue; a merged pull request is a ticket's as in step 4, else when the two have the same title or plainly name the same work. Where you cannot tell, leave the ticket as it is.
3. Fetch every issue changed since that time, open and closed, past any page limit, their discussion included; pull requests are not issues. One ticket per issue: an issue with a ticket has it updated in place, keeping its file name, the lines above its title and its plan, the plan marked outdated when the change calls for it; an open issue with no ticket gets one, its `Issue:` line linking the issue, when it was opened or reopened since that time, and none otherwise; an issue an answer-issue run is answering now, as `github-auto-reply answering` lists them where the project has that command, gets no ticket from you, nor its work queued: that run writes its ticket; a comment goes in only where it changes what the work is, never pasted; an issue now closed has its ticket closed, and gets none if it has none.
   A ticket you made in this step for an issue opened or reopened since that time is a quick win when the issue plainly says a small fix done one obvious way: effort 2 or less and uncertainty 2 or less on the scale of a plan; glance at the code it names to judge. For a quick win, write its plan too, `Effort:` and `Uncertainty:` above its title and a few lines on how to do it, then queue its work as the tickets skill says, linking the ticket. When in doubt, write the ticket only: it is planned and queued the usual way. Queue none where the project has no agent queue, and never a ticket that is waiting, held by someone, or already named on the queue. Never do the work yourself.
4. Fetch every pull request merged since that time, past any page limit, with its body. Each line `Closes tickets/<file>` in a body has that ticket closed, and so does each ticket whose `PR:` line links one of them, each with `tickets close <file> --pr <the pull request's address>`; a ticket already closed is nothing to do.
5. Record the time you noted as the new import time.

A ticket you close leaves the agent queue too, where the project has one: mark done every entry naming its file or its plan's file, `tickets/<name>.md` or `tickets/<name>.plan.md`, by that exact path. A ticket someone else holds is updated like any other but not closed: leave it open. If anything else fails once you started fetching, record no time: show an error to the user saying what failed, and stop.
