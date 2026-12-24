---
name: tickets
description: Where the project's tickets live, how to read and change them, how to claim a ticket so no two agents work the same one, how to queue one, and the formats.
---

# Tickets

The tickets (`tickets/<DATE>_<SLUG>.md`, with their `.plan.md` and `.lock.md` siblings) live in the project's agent data on this machine, never in the repository.

Read and change them with the `tickets` command, which is on your PATH: run it as `tickets`, never through `npx` (it is not on npm). Never pass `--force`: it is a person's.

Every command prints one JSON document; a refusal is `{"ok":false,"reason":…}` with why on stderr, exit 1. Every `<file>` below is a ticket's filename (`2042-01-01_some-ticket.md`) or the `tickets/…` path a queue entry links to; `put` also takes the ticket's `.plan.md` and `meta.json`.

## Read

```
tickets list                 every open ticket, as one JSON array; a row: file, title, summary, date,
                                                    planned, and when set priority, topics, issue, pr (set: the ticket is in
                                                    review), waiting (what it waits on), effort, uncertainty, outdated (the
                                                    plan says so), locked, lockedBy, url (its page on the
                                                    dashboard), link (what names it on the git host)
tickets show <file>          one ticket: its text, its plan, who holds it, its url and link; a closed
                                                    one too, its closed set ({"on": <yyyy-mm-dd>}): never work it
tickets meta                 when the tickets last caught up with the issue tracker:
                                                    {"lastImportedAt": <ISO 8601>}, or {} when no import was recorded
```

## Naming a ticket on the git host

Where a comment you write on the git host is about a ticket, write the ticket's `link` there, on a line of its own: `[Ticket](<url>)`, which opens its page. A pull request that closes a ticket has its line `Closes [tickets/<file>](<url>)`, its path linking the same page; write the ticket's `link` above it too. Take both from `tickets show <file>`: nothing else links a ticket for you.

## Change

```
tickets put <file>           write one whole file under tickets/ from stdin, creating it if new
                                                    (tickets put <file> < draft.md): a ticket, its plan, or meta.json
                                                    holding the object meta shows
tickets close <file> [--pr <url>]
                             when the ticket is not wanted, when its work is done with no pull
                                                    request to merge, or for the tracker update once its pull request merged
                                                    (--pr: its address, written as the ticket's PR: line where it has none):
                                                    the ticket goes to tickets/closed/ with its plan, its claim lifted, out of
                                                    list but its page still opening; refused while someone else holds it;
                                                    its queue entry, if any, stays: `queue done` it
```

## Claim before you plan or work a ticket

```
tickets claim <file>         {"ok":true,"file":…,"holder":…,"earlier":[…]}: the ticket is yours;
                                                    earlier: who claimed it before you, newest first, each a run's id or
                                                    a branch; read what they did before you start
                                                    {"ok":false,"reason":"claimed","holder":…}: someone else's: pick another,
                                                    and never remove or overwrite their claim
tickets release <file>       lift your own claim when the plan or the work is done, and before you
                                                    stop unless you closed the ticket: nothing lifts a claim on a timeout
                                                    {"ok":true,"file":…,"holder":…}: your claim is lifted
                                                    with "closed":true: its pull request had merged, so the ticket
                                                    closed with it
                                                    {"ok":false,"reason":"no-lock"}: nobody holds it: nothing to lift
                                                    {"ok":false,"reason":"not-holder","holder":…}: someone else holds it:
                                                    leave their claim
```

`put` ignores claims. You claim as `AGENT_ID` when it is set and not blank, else as your current branch: release from the branch you claimed on, or the claim stays until a person lifts it.

## An issue's ticket

An issue's ticket is the open ticket whose `Issue:` line links the issue (`tickets list`, its `issue`). Before you answer on an issue, or work on it, read its ticket with its plan: what you are asked may be answered there.

When you are asked to work on the issue, such as its fix or a pull request:
- its ticket is held by someone else, or in review (its `PR:` line) with a pull request not yours: it is being worked; say so where you were asked, with what that work is, and do none of it;
- else claim it before you start, read what those who claimed it before you did, and do the work its plan says. Where whoever asked, or the discussion after the plan, asks for something else, they win: say in the pull request's body where you left the plan and why. A ticket with no plan: claim it all the same and do the work without one; write no plan. Open its pull request and finish the ticket as below (the `Closes` lines of the body, the queue entry, the `PR:` line), also when it does only part of what the issue asks. If the work fails, release your claim.

A new issue you answer gets a ticket from you before you answer, when it has none: its `Issue:` line linking the issue, with no plan. Any other issue with no ticket: write none for it.

When someone with write access settles a choice a ticket's plan names, agreeing to its recommended option included, or asks to merge the ticket's pull request as it is, which settles every choice it made: claim the ticket, write into the plan who settled what and where, rate it again, and release your claim.

## Queue a ticket

When the repository has the `queue` skill, a ticket goes on the agent queue as a link, its title as the label, at the ticket's own `Priority:` (5 when it has none):

```
queue add '[<title>](tickets/<file>)' --priority <N>
```

A plan is asked for on the queue as the sentence `Create tickets/<name>.plan.md`. Once you wrote a ticket's plan, however you were asked to: `queue done` that entry when the queue holds it, and release your claim.

Once the work is committed and its pull request is open: `queue done` the entry, its exact text, write the pull request into the ticket as its `PR:` line (`put` the whole ticket, the line added above the title), and release your claim. The ticket is in review. Do not close it: it closes when the pull request merges, Tickets being told, as the line `Closes [tickets/<file>](<url>)` in the pull request's body or the ticket's `PR:` line names it; add `Closes #<number>` when the ticket has an issue.

A pull request that does only part of the ticket closes neither: its body has no `Closes tickets/<file>` nor `Closes #<number>`, and the ticket no `PR:` line, since each of them closes it. `queue done` the entry, write into the ticket what the pull request does, its address, and what is left, and release your claim: the ticket stays open for the rest.

## Formats

### A ticket: `tickets/<DATE>_<SLUG>.md`

`<DATE>` is yyyy-mm-dd, `<SLUG>` a succinct kebab-case slug of the title.

```md
Priority: 0-10 [optional; 10: critical, act immediately; 0: only if capacity]
Topics: [list-of-topics] [optional]
Issue: [#42](https://example.com/org/repo/issues/42) [optional: the issue this ticket tracks]
PR: [#1790](https://example.com/org/repo/pull/1790) [optional: the pull request that closes it]
Waiting: what it waits on [optional: no agent is handed it until a person removes the line]

# Ticket title

## TLDR

...

## Why it matters

...

[optional: more, under any heading]
```

A ticket with a `PR:` line is in review: skip it when choosing work, and never queue it while the line stands; remove the line to have it worked again. A `Waiting:` line names what the ticket waits on outside the work: skip the ticket when choosing work, and never queue it, nor a plan for it, while the line stands; only a person removes the line, when the wait is over. `Priority:` is a bare whole number from 0 to 10 above the `# ` title; anything else queues at 5.

### A plan: `tickets/<DATE>_<SLUG>.plan.md`

```md
Effort: 0-10 [0: trivial, 10: takes months]
Uncertainty: 0-10 [0: no meaningful alternatives, 10: highly uncertain how to implement]
Outdated: yes [optional: the ticket changed in a way that makes the plan outdated; a plan written again leaves it out]

# [Plan] Ticket title

One sentence saying what this file holds.

## Problems [optional: what is uncertain to implement, and why]

## Solutions [optional: ways to solve each problem, shortcuts included, and the one recommended, with why]

## Considerations [optional: everything to weigh, edge cases included]

## Implementation [optional: the concrete plan]

[optional: more, under any heading]
```

`Effort:` and `Uncertainty:` are bare whole numbers above the title, else absent. The uncertainty counts *significant* alternatives, not variability like syntax, and decides whether a human is needed before the work: 0 means clearly not.
