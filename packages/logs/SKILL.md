---
name: logs
description: The record of every session agents made on this project — what was asked, where the work went, how it ended, what the agent said — where it lives, how to read it, and when to look back before you work.
---

# Agent logs

Every session an agent made on this project leaves a record in the project's agent data on this computer, never in the repository. A session is two files under `sessions/<who>/`: the card, `<id>.json` — what was asked, the branch, the pull request, how it ended, what it cost — and the diary, `<id>.jsonl` — what the agent said along the way, its result.

A session started with no project that worked on a copy of this repo is recorded here too, under `sessions-elsewhere/<who>/`, the same two files: the list has it among the sessions, by when it started, with `"noProject": true`. It has no `branch` or `pr` of this repo on its card: its work here went to a branch of its copy.

Read them with the `logs` command, which is on your PATH: run it as `logs`, never through `npx` (it is not on npm). You only read: the program that ran an agent records its session, at its end. The command's `delete` and `patch`, and its `--full` flag, are for the dashboard that shows the sessions; never use them. A refusal exits 1 with a line on stderr.

## Read

```
logs [--branch <name>] [--limit N]
                                                    the sessions, newest first, as one JSON array of cards — the newest 20
                                                    unless --limit says otherwise; --branch keeps the sessions on one branch
logs show <id>               one session: its card, plus `diary`, the lines of what the agent
                                                    said, its result, how it ended, and what it cost
```

## Before you plan or work a ticket, read its earlier sessions

A ticket may have been worked before. Claiming it names who claimed it before you: a session's id, shaped like `2026-09-08T18-14-30-111Z`, read with `logs show <id>`, or else a branch, read with `logs --branch <name>`; no session on that branch means no record: read the branch itself. A `stopped` or `failed` session tells you what to avoid: read what its agent said before it ended. A `done` session with a `pr` means the work may already be there: read the pull request before doing it again.

## The card

```json
{
  "id": "2026-09-08T18-14-30-111Z",
  "startedAt": "2026-09-08T18:14:30.651Z",
  "endedAt": "2026-09-08T18:15:40.433Z",
  "status": "done",
  "intent": "what the agent was asked to do",
  "driver": "claude-code",
  "model": "opus",
  "branch": "agent-2026-09-08T18-14-30-111Z",
  "pr": { "number": 1765, "url": "https://example.com/org/repo/pull/1765" },
  "cost": 0.62
}
```

`status` is `running`, `done`, `stopped`, `failed` or `waiting` (ended on a question the agent asked, until it is answered). `cost` is in US dollars. Every field but `id`, `startedAt` and `status` is absent when unknown.

## The diary

One JSON object per line. Four kinds are the agent's, in the order they happened:

```
{"kind":"said","text":"…"}                       something the agent said
{"kind":"result","text":"…"}                     the agent's final answer for a turn
{"kind":"cost","usd":0.62}                       what a stretch of the session cost, in US dollars
{"kind":"ended","status":"failed","detail":"…"}  how the session ended; detail when it did not end well
```

Each line may also carry `at`, the time it was written, in the card's format.
