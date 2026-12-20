import type { Doing, Step } from './calls.js'

// The VM's steps and doings, in Settings › Safe's words: the same as the command's (`../src/vm.ts`), which
// the dashboard does not load, as it holds Node's own modules.

export const STEP_WORDS: Record<Step, string> = {
  needs: 'Installing what the VM needs',
  lima: 'Downloading Lima, which runs the VM',
  create: 'Downloading Linux and making the VM',
  start: 'Starting the VM',
  openagent: 'Installing OpenAgent in the VM',
  closed: "Checking that the VM can't reach programs on this computer",
}

export const DOING_WORDS: Record<Doing, string> = {
  'set up': 'Setting up',
  start: 'Starting',
  stop: 'Stopping',
  resize: 'Resizing',
  delete: 'Deleting',
}
