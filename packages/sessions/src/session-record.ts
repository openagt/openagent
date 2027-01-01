// The sessions' records as a browser reads them too (#2394, decision 15): what the two files of a record
// hold, and the sessions walked through a reader of the files it is handed. Nothing here reaches past that
// reader, so a module's dashboard bundles it; the package's root holds the engine beside it, which is Node's.
export * from './record.js'
export * from './records.js'
