---
name: update-tickets
description: Bring the project's tickets up to date with its issue tracker, and queue the work of the plain quick wins among the new issues, unattended.
disable-model-invocation: true
schedule:
  starts-off: true
  every: 5m
  waits-for: when an issue changed since the last import, other than only comments of OpenAgent's agents, open or with an open ticket, and no agent at work is assigned to it, or nothing was imported yet
  when: |-
    tickets close-merged >/dev/null || exit
    meta=$(tickets meta) || exit; since=$(printf '%s\n' "$meta" | jq -r .lastImportedAt)
    issues=$(if [ "$since" = null ]; then echo '{}'; else gh api graphql -F owner='{owner}' -F name='{repo}' -f since="$since" -f query='query($owner: String!, $name: String!, $since: DateTime!) { repository(owner: $owner, name: $name) { issues(first: 100, filterBy: { since: $since }, orderBy: { field: UPDATED_AT, direction: DESC }) { nodes { number title url state createdAt updatedAt lastEditedAt timelineItems(since: $since, first: 10, itemTypes: [CLOSED_EVENT, REOPENED_EVENT, RENAMED_TITLE_EVENT]) { nodes { __typename } } comments(last: 100) { nodes { body createdAt lastEditedAt } } } } } }'; fi) || exit
    open=$(tickets list) || exit; assigned=$(tickets assigned) || exit
    printf '%s\n' "$issues" | jq -r --arg since "$since" --argjson open "$open" --argjson assigned "$assigned" 'def t: sub("\\.[0-9]+"; "") | fromdateiso8601; def lately: . != null and t >= ($since | t); def agents: [(.comments.nodes // [])[] | select((.createdAt | lately) or (.lastEditedAt | lately))] | length > 0 and all(.[]; .body | contains("<!-- openagent -->")); (.data.repository.issues.nodes // [])[] | select((.createdAt | lately) or (.lastEditedAt | lately) or (.timelineItems.nodes // [] | length > 0) or (agents | not)) | select((.url | ascii_downcase) as $url | $assigned | all((.issue | ascii_downcase) != $url)) | select(.state == "OPEN" or ((.url | ascii_downcase) as $url | $open | any((.issue.url // "" | ascii_downcase) == $url))) | "An issue changed: #\(.number), \"\(.title)\" (\(.url))."'
    printf '%s\n' "$meta" | jq -r 'select(.lastImportedAt == null) | "Nothing was imported yet: this is the first import."'
  finishes: Only updates tickets. It never opens a pull request.
---

Bring the tickets up to date with the project's issue tracker. Nobody will answer you: never ask, decide yourself.

1. Note the current UTC time to the second, like `2026-09-26T12:25:28Z`, before you fetch anything: it is the import time you record at the end.
2. If this project has no ticketing system, or the tracker cannot be reached, or you are not logged in to it, show an error to the user saying which and stop. Read when the tickets last caught up with the tracker. If there is no such time and no tickets at all, this is a first import: bring every open issue across, one ticket each, its `Issue:` line linking the issue, then go to step 4. If there are tickets but no such time, they were written here and never imported: this is a first update, and in step 3 "since that time" means since ever. Before you write anything, match what you fetch to the tickets already there, so none is made twice: an issue is a ticket's when the ticket's `Issue:` line links it, else when the two have the same title or plainly name the same work, and a ticket matched by its title gets the `Issue:` line linking its issue. Where you cannot tell, leave the ticket as it is.
3. Fetch every issue changed since that time, open and closed, past any page limit, their discussion included; pull requests are not issues. One ticket per issue: an issue with a ticket has it updated in place, keeping its file name, the lines above its title and its plan, the plan marked outdated when the change calls for it; an open issue with no ticket gets one, its `Issue:` line linking the issue, when it was opened or reopened since that time, and none otherwise; an issue whose ticket someone holds, or that an agent at work is assigned to (`tickets assigned` lists them), has its ticket updated, or made as above, but never closed by you, nor its work queued: whoever works on it does; a comment goes in only where it changes what the work is, never pasted; an issue now closed has its ticket closed, and gets none if it has none.
   A ticket you made in this step for an issue opened or reopened since that time is a quick win when the issue plainly says a small fix done one obvious way: effort 2 or less and uncertainty 2 or less on the scale of a plan; glance at the code it names to judge. For a quick win, write its plan too, `Effort:` and `Uncertainty:` above its title and a few lines on how to do it, then queue its work as the tickets skill says, linking the ticket. When in doubt, write the ticket only. Never queue a ticket that is waiting, held by someone, whose issue an agent at work is assigned to, or already named on the queue. Never do the work yourself.
4. Record the time you noted as the new import time.

A ticket you close leaves the agent queue too: mark done every entry naming its file or its plan's file, `tickets/<name>.md` or `tickets/<name>.plan.md`, by that exact path. A ticket closes by itself as its pull request merges: Tickets is told of the merge. If anything else fails once you started fetching, record no time: show an error to the user saying what failed, and stop.
