// `@openagt/team`: Team mode, one computer shared by a team, each person signed in with GitHub as themselves:
// who a call or a session is for and what is theirs (`team.ts`), and who is on the team, as the dashboard keeps
// it in a file (`team-file.ts`). It depends on no other package.
export { CALLER_ENV, callerEnv, callerFromEnv, callerNow, readCallersWith, guestOf, noreplyEmail, anyOwner, inTurnFor, ownedFor, mayRemove, ownsIt, whoseIs, isAgentLogin, sameLogin, personOf, teamCallerOf, type TeamCaller } from './team.js'
export { TEAM_FILE, mayEnter, ownersOf, readTeam, teamPath, teammateOf, withRoleNow, type Team, type TeamMember, type TeamPerson, type TeamSession } from './team-file.js'
