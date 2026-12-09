import type * as impl from '../../src/dashboard-rpc/update.js'
import { rpc } from '../lib/rpc.js'

export type { CheckoutUpdate, UpdateCommit, UpdateStep } from '../../src/update/updater.js'

// The update of an OpenAgent run from a git checkout (#2452): where it stands, a look at origin's main, and the owner's press.
export const onCheckoutUpdate = rpc<typeof impl.onCheckoutUpdate>('onCheckoutUpdate')
export const checkCheckoutUpdate = rpc<typeof impl.checkCheckoutUpdate>('checkCheckoutUpdate')
export const startCheckoutUpdate = rpc<typeof impl.startCheckoutUpdate>('startCheckoutUpdate')
// The commits an update brought: "What changed" on a session it paused.
export const updateCommits = rpc<typeof impl.updateCommits>('updateCommits')
// Whether the machine keeps itself on origin's main, and its owner's switch.
export const onKeepLatest = rpc<typeof impl.onKeepLatest>('onKeepLatest')
export const setKeepLatest = rpc<typeof impl.setKeepLatest>('setKeepLatest')
