---
name: account-rotation
description: Add, list, rename or remove the Claude Code, Codex and OpenCode accounts that sessions use, when the person asks you to.
---

# Account rotation

A person can give an agent provider several accounts. Sessions OpenAgent starts (`@openagt/sessions`) take the free one that resets first (its week, or its month where its plan has no week), a free plan after every paid one, and when it hits its usage limit, or the agent refuses it (its plan ended, a payment is past due), the same conversation goes on with the next free one. Another account to start on is picked in a session's profile (Settings › Agent profiles, Default for every session), or for one session beside its message box, not with this command; `Automatic` there picks none. `claude`, `codex` or `opencode` started in a terminal stays on its own login.

An OpenCode account is a person, with a login at each provider they use (ChatGPT, GitHub Copilot, an API key), and its models are those of its logins, beside the free ones, which need none. With none picked, a session is on this computer's own logins. At a limit it goes on with another account only where that one has the same model; else it stops. OpenCode does not say how full an account is.

Run the `account-rotation` command, always by its full name: `npx -p @openagt/sessions@0.1 account-rotation`. It prints one JSON document; a refusal exits 1 with why on stderr; a wrong command line exits 2. Change the accounts only when the person asks.

```
npx -p @openagt/sessions@0.1 account-rotation list                       {"claude":[…],"codex":[…],"opencode":[…],"notInstalled":[…],"ofProviders":["opencode"]}, each in the order sessions try them
npx -p @openagt/sessions@0.1 account-rotation usage                      how full each account is now, where it can be read; can take 20 seconds
npx -p @openagt/sessions@0.1 account-rotation add <claude|codex> <name>  start adding a new account; answers at once
npx -p @openagt/sessions@0.1 account-rotation add opencode <name> <provider>  start a sign-in at a provider for the account <name>, a new one where there is none
npx -p @openagt/sessions@0.1 account-rotation add opencode <name> <provider> --key  the same with an API key on standard input, done as it answers
npx -p @openagt/sessions@0.1 account-rotation providers opencode         the providers, by the `id` the commands take
npx -p @openagt/sessions@0.1 account-rotation sign-out opencode <name> <provider>  take one login off an account
npx -p @openagt/sessions@0.1 account-rotation adding                     {"claude":{…},"codex":{…}}, how adding stands
npx -p @openagt/sessions@0.1 account-rotation add-code <claude|codex|opencode>    hand the sign-in the code the person pasted, on standard input
npx -p @openagt/sessions@0.1 account-rotation add-cancel <claude|codex|opencode>  stop adding
npx -p @openagt/sessions@0.1 account-rotation remove <claude|codex|opencode> <name> remove an added account
npx -p @openagt/sessions@0.1 account-rotation sign-out <claude|codex|opencode>    sign the person's own login out
npx -p @openagt/sessions@0.1 account-rotation rename <claude|codex|opencode> <name> <new name>
                                                                             call the account <new name> from now on, the person's own login too
```

`notInstalled` names the agents whose program this computer does not have: an account of one cannot be added until it is installed. `remove` and `rename` answer with that agent's list. An account in a list has `name`, `own` (true for the person's own login, which cannot be removed), and, when known, `who` (who a login the person gave no name is: show it, but commands take `name`), `signedInAs` (who the login is at the agent's service: its `name`, `email` and `plan`; an OpenCode account's `logins`, one for each provider), `limits` (an OpenCode account's, by provider: what keeps it out for that provider's models alone), `signedOut` (the agent has no login of the person's: sessions skip it while another account is there), `computer` (the computer the person's own login is on), `limitedUntil` (epoch milliseconds, no session picks it before then), `refused` (why its agent refused it, when that and not a limit keeps it out until `limitedUntil`) and `windows` (how full it was on its last session; `usage` says now: `windows` shortest first, and `at`, epoch milliseconds, when that is still from a last session).

`add` starts the sign-in and answers at once; it goes on by itself for up to 10 minutes. Tell the person to sign in to the account being added, not one they are already signed in to. Then read `adding` until that agent's answer has no `adding`: `{"adding":{"name":…}}` while it goes, with `url` once there is a page to sign in at, and `{"failed":…}` if it did not go through. Then the account is in `list`.

On this computer the browser opens by itself; with Codex, `url` is what the person copies into a private window if the browser is signed in to another account. On a computer with no browser, give the person `url` to open on their own device. With `paste`, they bring back the code the page shows: pass it to `add-code` on standard input. With `code`, they type it at `url` themselves.

`sign-out` signs the person's own login out, their terminal too, with the agent's own logout. Run it only when the person asks for that.
