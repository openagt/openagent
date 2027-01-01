---
name: scheduler
description: "Start and stop the project's scheduler, switch the automations it starts on a schedule on or off, set their pace, or start one now, when the person asks you to."
---

# Scheduler

The scheduler starts agents on a schedule: the project's skills say which automations can run on one, and each computer switches them on for itself.

Run the `scheduler` command at the project's root, which is on your PATH: run it as `scheduler`, never through `npx` (it is not on npm). It prints one JSON document; a refusal exits 1 with why on stderr.

Change it only when the person asks: every session it starts counts toward their usage limits.

```
scheduler status                  on, running, the switches, and schedule: every automation
                                                          that can run on a schedule, with its pace (every), its check (when)
scheduler start                   the scheduler on, ticking every minute in its own process
scheduler stop                    the scheduler off; sessions in flight go to their end
scheduler switch <automation> on|off whether an automation runs on this computer; every one starts off, but one with withPlugin in status: it is on wherever that plugin is
scheduler pace <automation> <N<m|h|d|w|mo>|work|skill> [HH:MM]
                                                          how often at most it starts; work: whenever its check finds work;
                                                          skill: its skill's own pace again
scheduler now <automation>           one session of it now, whatever its switch and pace
```

An automation is named as `status` names it, quoted when it has a word after it. A switched-on automation starts nothing while the scheduler is off: switch it on, then `start`.

The rest, such as an automation's agent, model, effort, account, publish level, or the person's own automations, is in its usage: `scheduler` with no command prints it.
