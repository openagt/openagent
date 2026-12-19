# @openagt/hooks

The Hooks API: every contract a plugin plugs into OpenAgent through. OpenAgent's own parts (the
tickets, the queue, GitHub, even the agent's turns) are written with it, so a plugin of yours can do
what they do.

## What a plugin is

A package with up to three entries, each there only if it is needed:

| Entry | What it is | Written with |
|---|---|---|
| `./module` | its Node part: what it does in a run and in the app | `defineModule` of `@openagt/hooks` |
| `./dashboard` | its UI part: what it adds to the dashboard | `defineUiModule` of `@openagt/ui/module` |
| `./server` | functions its UI part calls | `read` and `act` of `@openagt/hooks/rpc` |

### The Node hooks

| Hook | What it adds |
|---|---|
| `run.step` | a step of every run, before or after the agent's turns (`RunOrder`) |
| `run.skills` | skills for the run's agent |
| `run.agent` | a coding agent |
| `run.host` | a place runs run in |
| `account.access` | accounts, at a git host say |
| `store.backend` | a place the data is kept in |
| `app.lifecycle` | work of its own while OpenAgent is open |
| `app.attention` | what needs the person: to set up, or waiting on them |
| `app.route` | an address for callers that are no page of the dashboard |
| `automation.limit` | where the runs automations start by themselves may go, or why not |
| `cli.command` | a word of the `openagent` command: `openagent <word> …` |
| `app.uninstall` | its part in `openagent --uninstall`: why not yet, and what it takes off |

### The UI hooks

| Hook | What it adds | Places, among others |
|---|---|---|
| `ui.view` | a component | `app.page` (a page), `overview.card`, `settings.section`, `settings.updates` (a part of Settings › Updates), `chat.pane`, `chat.call`, `composer.control`, `rail.press` (a press on the rail, beside Search and Settings), `app.banner` (the strip across the top, while it says it shows) |
| `ui.action` | something to do | `project.menu`, `chat.menu`, `link.menu`, `chat.handoff` |
| `ui.option` | something to pick in a shared menu | `composer.commands`, `composer.auto` |
| `ui.render` | how a kind of content looks | a question, a text in markdown, a code block's language |

Each hook and each place says what it is given, beside its type: [`src/module.ts`](src/module.ts),
[`src/run.ts`](src/run.ts), [`src/app.ts`](src/app.ts) and [`src/ui.ts`](src/ui.ts).

## A first plugin

A plugin that tells every agent one thing before it starts, and adds a page.

`packages/hello/src/module.ts`, its Node part:

```ts
import { defineModule, RunOrder } from '@openagt/hooks'

export default defineModule({
  name: 'hello',
  // A plugin has a switch in Settings › Plugins; this one is kept per project.
  plugin: { scope: 'project', label: 'Hello', about: 'Asks every agent to say hello first.' },
  hooks: {
    'run.step': [{ order: RunOrder.CONTEXT, name: 'ask for a hello', run: ctx => void ctx.context.push({ text: 'Say hello first.' }) }],
  },
})
```

`packages/hello/dashboard/index.tsx`, its UI part:

```tsx
import { defineUiModule, Page } from '@openagt/ui/module'
import { Hand } from 'lucide-react'

export default defineUiModule({
  name: 'hello',
  hooks: {
    'ui.view': [{ place: 'app.page', id: 'hello', label: 'Hello', icon: Hand, View: () => <Page title="Hello">Hello.</Page> }],
  },
})
```

Copy `package.json`, `tsconfig*.json` and `dashboard/*config*` from [`packages/discover`](../discover),
and name the package `@openagt/hello` (with no `./server`, leave that export out). Then, as no plugin
is installed from outside a checkout yet:

1. Add `"@openagt/hello": "workspace:*"` to the dependencies of [`packages/dashboard`](../dashboard).
2. Add `{ package: '@openagt/hello' }` to its [`src/distribution.ts`](../dashboard/src/distribution.ts).
   A plugin starts off; `on: true` starts it on. `for: 'computer'` is for one of the person's or the
   computer's, on in no project in particular.
3. `pnpm install && pnpm build`, start `node packages/dashboard/dist/bin.js`, and switch Hello on in
   **Settings › Plugins**.

## Going on

- **Settings**: `defineSetting` names a value kept per person, per computer or per project; a hook
  reads it with `settings.get`, and a person never has to write a file.
- **The server part**: `export const list = read(async (host, input) => …)` in `src/server.ts`, called
  from the UI part with `rpcClient<typeof import('../src/server.js')>(host).list(projectId, input)`.
  A call's input is up to 16 KB of JSON; one that takes a payload whole (an image) says how much:
  `act(fn, { maxInput })`.
- **Tests**: `@openagt/hooks/testing` has fakes of everything a hook is given, and
  `@openagt/ui/module/testing` renders a UI part alone.
- **Examples**, small to large: [`discover`](../discover) (a page and a card),
  [`notifications-command`](../notifications-command) (a run step and a setting),
  [`ask`](../ask) (a step, a skill, and what waits on you), [`tickets`](../tickets) (all of it).
