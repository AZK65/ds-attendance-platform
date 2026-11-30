// What a new turn re-sends to the model.
//
// Every model call carries the whole conversation, so a long tool result
// (a contact list, a month of invoices) is paid for again on every later
// call in the chat. Once a turn is over the agent has already answered from
// that result; what later turns need from it is the top — names, ids, phone
// numbers — not the two-hundredth row. So results from finished turns are
// cut down, and the agent is told it can read again.

import type { LlmMessage } from './types'

/** Tool results from finished turns longer than this are shortened. */
export const OLD_RESULT_CHARS = 3_000

const SHORTENED = ' …[shortened to save space — run the tool again if you need the rest]'

/**
 * Shortens the tool results of turns that are already finished. Call it when
 * a NEW user turn starts, never when resuming a paused one: the paused turn's
 * own results are still in use.
 */
export function compactHistory(messages: LlmMessage[]): LlmMessage[] {
  return messages.map(message =>
    message.role === 'tool' && message.content.length > OLD_RESULT_CHARS
      ? { ...message, content: message.content.slice(0, OLD_RESULT_CHARS) + SHORTENED }
      : message,
  )
}
