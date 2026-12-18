import type * as impl from '../../src/dashboard-rpc/update.js'
import { rpc } from '../lib/rpc.js'

export type { UpdateChange, UpdateFrom } from '../../src/update/source.js'
export type { OpenAgentUpdate, UpdateList, UpdateStep } from '../../src/update/updater.js'

// OpenAgent's own update (#2452): where it stands, a look for the newest, what it lists, and the owner's press.
export const onOpenAgentUpdate = rpc<typeof impl.onOpenAgentUpdate>('onOpenAgentUpdate')
export const checkOpenAgentUpdate = rpc<typeof impl.checkOpenAgentUpdate>('checkOpenAgentUpdate')
export const startOpenAgentUpdate = rpc<typeof impl.startOpenAgentUpdate>('startOpenAgentUpdate')
export const onUpdateList = rpc<typeof impl.onUpdateList>('onUpdateList')
// The owner's pick of the branch a checkout follows (#2855).
export const followUpdateBranch = rpc<typeof impl.followUpdateBranch>('followUpdateBranch')
// The updates from one to another: "What changed" on a session an update paused, and on the gear.
export const updateChanges = rpc<typeof impl.updateChanges>('updateChanges')
// Whether the machine updates OpenAgent by itself, and its owner's switch.
export const onUpdateAutomatically = rpc<typeof impl.onUpdateAutomatically>('onUpdateAutomatically')
export const setUpdateAutomatically = rpc<typeof impl.setUpdateAutomatically>('setUpdateAutomatically')
