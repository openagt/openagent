---
name: discord
description: Post a message to the team's Discord channel from the shell, when a task asks you to tell people something there.
---

# Discord

Post one message to a Discord channel with the `discord` command, which is on your PATH: run it as `discord`, never through `npx`, which would look for it on npm, where it is not.

```
discord send "<message>"     post the message to this machine's webhook
discord status               whether this machine has a webhook, and where it comes from
```

Quote the message as one argument. It is posted as a Discord message, so Discord's markdown formats it (`*`, `_`, backticks), up to 2,000 characters (a longer one is cut and says so); `@everyone` and other mentions in it do not ping anyone.

The channel is the one whose webhook this machine was given, by a person: `discord setup <webhook>` saves it for this user on this machine, `discord setup --clear` forgets it, and `DISCORD_WEBHOOK` in the environment wins over the saved one. Never ask for the webhook, never print it, and never write it into the repository: anyone holding it can post to the channel.

`send`, `setup` and `status` print one JSON line on stdout. A refusal exits 1 with the reason on stderr: `no-webhook` (none on this machine: say so and go on, a person sets it), `not-posted` (Discord or the network refused it; the detail says which, never the URL), `empty`, and for `setup`, `invalid`. A wrong command line exits 2 with what was wrong and a pointer to `--help` on stderr.

## A message when a run needs you

OpenAgent can run a command of the person's when a run needs them, with the message in `$MESSAGE`: its notifications-command plugin, the command typed in Settings › Notification command. This is the command:

```
discord send "$MESSAGE"
```
