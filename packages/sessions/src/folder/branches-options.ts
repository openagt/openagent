// What a session is told of its git work, and what is found out about it: git-branches' part of its options and its facts.

/**
 * A repo a session has as context: the folder it is copied from, the name of its copy in the
 * session's folder, and the branch of origin's its copy starts from, by its name; origin's default
 * branch when none is named.
 */
export interface SessionRepo {
  name: string
  from: string
  base?: string
}

/**
 * A project the person has, which a session may bring in itself (Auto): its name, as the person
 * knows it, and its folder on this computer.
 */
export interface SessionProject {
  name: string
  dir: string
}

/** Where a session of a project works: the project's own folder, or a checkout and a branch of its own. */
export type WorksIn = 'folder' | 'branch'

/** Whether a session on these options works in the project's own folder ({@link GitBranchesOptions.worksIn}): it has no branch, and publishes nothing. */
export function worksInFolder(options: { 'git-branches'?: GitBranchesOptions } | undefined): boolean {
  return options?.['git-branches']?.worksIn === 'folder'
}

/** git-branches' slice: where the session's own branch starts, or the branch it works on; and the repos it has as context. */
export interface GitBranchesOptions {
  /**
   * Where the session works: `folder`, the project's own folder as it is, on the branch it has out,
   * with the person's uncommitted edits and the files git ignores, no branch made and no commit
   * asked for; else a checkout of its own, on a branch of its own, which the options below are
   * about. Only a session started from the dashboard on a person's own computer is given the folder.
   */
  worksIn?: WorksIn
  /** A branch of this clone, or origin's copy of one; origin's default branch when absent. */
  base?: string
  /** A branch that exists, worked on in place of a fresh one: a person's pull request's. */
  branch?: string
  /**
   * The repos copied into the session's folder, each under its name there: where a session with no
   * project works, beside the checkout of a session in a project. `base` is the branch of its origin a
   * copy starts from, by its name; origin's default branch when none is named.
   */
  repos?: { name: string; from: string; base?: string }[]
  /**
   * The person's projects the session may bring in itself, each by its name and folder (Auto): its
   * agent is told their names, and its `add` command copies one into the session's folder.
   */
  projects?: { name: string; dir: string }[]
}

/** git-branches' facts: the session's branch and where its own work begins on it, and how its checkout went. */
export interface GitBranchesFacts {
  /** The branch the session's work is on: the one its checkout was made on, then the one the agent left it on. None for a folder with no branch. */
  branch?: string
  /** The commit the session's own branch was made at, where its own work begins; none for a branch it was given. */
  baseCommit?: string
  /** The last commit of the session's work, once its main agent landed it: its branch is gone, and its work is read here. */
  landed?: string
  /** The session's branch was gone everywhere, and was made again for this resume from where its base is now. */
  again?: true
  /** How the session's checkout went once the session ended: reclaimed, with the branches that went with it, or kept and why. */
  reclaimed?: { reclaimed: true; deleted?: string[] } | { reclaimed: false; reason: string }
  /**
   * The copies of the session's repos (`GitBranchesOptions.repos`) made for this start of a session in a
   * project, beside its checkout: the folder they are in, the branch each is on, and the repos
   * copied now. The agent is told where they are before it starts.
   */
  copies?: { folder: string; branch: string; made: { name: string; from: string }[] }
  /** Every repo the session has a copy of, where its project adds some beside the ones its options name: what its record keeps. */
  repos?: { name: string; from: string; base?: string }[]
  /**
   * The work the person discarded, by the last commit of each branch it was on (the session's own, a
   * copy's): it no longer waits on them. The branch and its commits stay, and a commit made on it
   * since is new work, which waits again.
   */
  setAside?: string[]
}
