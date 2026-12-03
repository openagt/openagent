import type * as impl from '../../src/dashboard-rpc/update.js'
import { rpc } from '../lib/rpc.js'

export type { CheckoutUpdate, UpdateStep } from '../../src/update/updater.js'

// The update of an OpenAgent run from a git checkout (#2452): where it stands, and the owner's press.
export const onCheckoutUpdate = rpc<typeof impl.onCheckoutUpdate>('onCheckoutUpdate')
export const startCheckoutUpdate = rpc<typeof impl.startCheckoutUpdate>('startCheckoutUpdate')
