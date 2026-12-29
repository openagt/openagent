/** projects' facts: where on this computer the repos its project adds beside its own are. */
export interface ProjectsFacts {
  /**
   * The folders of the repos the run's project adds beside its own (`ProjectRecord.repos`), found
   * on this computer or cloned to it as the run starts: git-branches copies each into the
   * session's folder beside the repos picked for the run, as it copies those.
   */
  beside?: string[]
}
