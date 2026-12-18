// What a module adds to the `openagent` command and to its `--uninstall`, which run with no
// dashboard: every module of the distribution is asked, a plugin's whether it is on or off, since
// what a plugin put on the computer is there either way.

/** The word a command is typed with after `openagent`: lower-case words joined by dashes. */
export const COMMAND_NAME = /^[a-z][a-z0-9]*(-[a-z0-9]+)*$/

/** A word a module adds to the `openagent` command: `openagent <name> …`. */
export interface CliCommand {
  /** The word typed after `openagent`: `vm`. */
  name: string
  /** One line for `openagent --help`: what it does. */
  about: string
  /** Run it with the words typed after its name: its exit code. */
  run(argv: string[]): Promise<number>
}

/** A module's part in `openagent --uninstall`, which takes OpenAgent off this computer. */
export interface AppUninstall {
  /**
   * Why OpenAgent may not be taken off yet, in words for a terminal that say what to do first; none
   * when it may. Every module is asked before anything is touched.
   */
  check?(): Promise<string | undefined>
  /**
   * Take off what the module put on this computer, once every module said OpenAgent may go, before
   * the install takes off OpenAgent itself. Throwing stops the uninstall there, with OpenAgent still
   * on the computer, so that it can run again: what was taken off stays off.
   */
  remove?(): Promise<void>
}
