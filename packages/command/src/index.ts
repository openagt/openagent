// `@openagt/command`: what every OpenAgent command keeps, so an agent, a person and OpenAgent read any of them
// the same way (`command.ts`), and the text of its `--help` (`help.ts`).
export { FAILED, GIT_FAILED, Refused, UsageError, commandReader, commandWrite, inRepo, parseCommandArgs, runCommandLine, unknownWord, usageError, wrongArguments, type Command, type CommandLine, type CommandOutput, type Failure, type ParsedArgs, type Refusal } from './command.js'
export { HELP_WIDTH, helpRows, helpText, type HelpRow } from './help.js'
