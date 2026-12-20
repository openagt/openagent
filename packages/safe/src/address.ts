// Where the VM's programs are reached from its computer, for the dashboard too: no Node.js here.

/**
 * The address the VM's programs are reached at from its computer, OpenAgent among them: an address
 * of the computer's own (127.0.0.0/8), so nothing beyond it answers there, and another host than
 * `localhost`, so a page the VM serves has none of the cookies of the pages the computer serves.
 */
export const VM_ADDRESS = '127.42.0.0'

/** Where the person opens the VM's OpenAgent: its address, at the port OpenAgent answers on (the install's `DASHBOARD_PORT`). */
export const VM_URL = `http://${VM_ADDRESS}:4200`
