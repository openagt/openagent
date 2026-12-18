import type * as impl from '../../src/dashboard-rpc/warnings.js'
import { rpc } from '../lib/rpc.js'

export const onWarnings = rpc<typeof impl.onWarnings>('onWarnings')
