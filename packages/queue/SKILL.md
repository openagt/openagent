---
name: queue
description: Where the project's agent queue lives, how to read it and change it, and its format.
---

# The agent queue

The agent queue (`TODO_AGENTS.md`) lives in the project's agent data on this machine, never in the repository; your checkout does not contain it. It lists every task agents will work on next, in the order they will be taken.

Read and change it with the `queue` command, which is on your PATH: run it as `queue`, never through `npx` (it is not on npm). A refusal exits 1 with a line on stderr.

## Read

```
queue                        the open entries, in order of work, as one JSON array
```

## Change

```
queue add <text> [--priority N]
                                                    put an entry on the queue; --priority (0-10) places it at the end of
                                                    that section; without it, the entry goes at the end of the file
queue done <entry>           remove an entry: one quoted argument, exactly as `queue`
                                                    printed it; done means deleted
```

## Format

```md
## Priority 10 (critical — act immediately)

...

## Priority 9

- [Succinct description](/link-for-more-details)
- Or self-contained TODO item with complete description of what should be done

...

## Priority 0 (only if capacity)

...
```

Priority 10 is rarely used (e.g. critical production bugs). Within a priority, the first tasks have higher priority.
