import type { DriverEvent } from '@openagt/agent-driver'

// JSON-RPC over stdio, one message a line: how a client and an ACP agent talk. Each side asks the
// other (a request, answered by its id) and tells it things (a notification, no id).

/** A JSON object of a message: nothing in it is trusted to have a shape. */
export type Json = Record<string, unknown>

/** `value` when it is a JSON object, else an empty one. */
export function object(value: unknown): Json {
  return typeof value === 'object' && value !== null && !Array.isArray(value) ? (value as Json) : {}
}

/** `value` when it is a text that is not empty. */
export function text(value: unknown): string | undefined {
  return typeof value === 'string' && value !== '' ? value : undefined
}

/** Why the agent refused a request. */
export interface RpcError {
  code: number
  message: string
  /** What the agent adds, in a shape of its own. */
  data?: Json
}

/** What to do with the answer to a request: the events it makes. */
type Answered = (result: Json) => DriverEvent[]
type Refused = (error: RpcError) => DriverEvent[]

/** What the agent says on its own: a notification, or a request, which `reply` answers. */
export interface Incoming {
  method: string
  params: Json
  /** Only on a request. */
  reply?: (answer: { result: Json } | { error: RpcError }) => void
}

/** One side of the conversation: writes requests, and matches each answer to its own. */
export class RpcClient {
  private nextId = 0
  private readonly pending = new Map<number, { answered: Answered; refused: Refused }>()

  constructor(private readonly write: (line: string) => void) {}

  request(method: string, params: Json, answered: Answered, refused: Refused): void {
    const id = ++this.nextId
    this.pending.set(id, { answered, refused })
    this.send({ id, method, params })
  }

  notify(method: string, params: Json): void {
    this.send({ method, params })
  }

  /** Read one line: an answer's events, or what the agent says on its own handed to `incoming`. A line that is no message says nothing. */
  read(line: string, incoming: (message: Incoming) => DriverEvent[]): DriverEvent[] {
    let message: Json
    try {
      message = object(JSON.parse(line))
    } catch {
      return []
    }
    const { id, method } = message
    if (typeof method === 'string') {
      const asks = typeof id === 'number' || typeof id === 'string'
      return incoming({ method, params: object(message['params']), ...(asks ? { reply: answer => this.send({ id, ...answer }) } : {}) })
    }
    const waiting = typeof id === 'number' ? this.pending.get(id) : undefined
    if (waiting === undefined) return []
    this.pending.delete(id as number)
    if (message['error'] === undefined) return waiting.answered(object(message['result']))
    const error = object(message['error'])
    return waiting.refused({ code: typeof error['code'] === 'number' ? error['code'] : 0, message: text(error['message'])?.trim() ?? 'it gave no reason', data: object(error['data']) })
  }

  private send(message: Json): void {
    this.write(JSON.stringify({ jsonrpc: '2.0', ...message }))
  }
}
