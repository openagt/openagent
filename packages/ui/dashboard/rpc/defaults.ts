import type * as impl from '../../src/dashboard-rpc/defaults.js'
import { rpc } from '../lib/rpc.js'

export const onSessionDefaults = rpc<typeof impl.onSessionDefaults>('onSessionDefaults')
