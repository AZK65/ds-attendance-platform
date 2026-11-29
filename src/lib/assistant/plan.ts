import type { AssistantChannel, AssistantProposal } from './types'

export interface AssistantPlan {
  proposal: AssistantProposal | null
  scriptedReply: string
}

function tidy(value: string): string {
  return value.replace(/^[\s"'“”]+|[\s"'“”.?!]+$/g, '').replace(/\s+/g, ' ').trim()
}

function channelFrom(text: string): AssistantChannel {
  if (/\be-?mail\b/i.test(text)) return 'email'
  if (/\b(sms|text message)\b/i.test(text)) return 'sms'
  return 'whatsapp'
}

function splitAudience(rest: string): { audienceQuery: string; body: string } {
  const colon = rest.match(/^(.+?)\s*:\s*([\s\S]+)$/)
  if (colon && tidy(colon[1])) {
    return { audienceQuery: tidy(colon[1]), body: colon[2].trim() }
  }
  const saying = rest.match(/^(.+?)\s+(?:saying|that)\s+([\s\S]+)$/i)
  if (saying && tidy(saying[1]) && saying[2].trim()) {
    return { audienceQuery: tidy(saying[1]), body: saying[2].trim() }
  }
  return { audienceQuery: tidy(rest), body: '' }
}

function draftPlan(audienceAndBody: string, channelHint: string): AssistantPlan | null {
  const { audienceQuery, body } = splitAudience(audienceAndBody)
  if (audienceQuery.length < 2 && !body) return null
  const channel = channelFrom(`${channelHint} ${audienceAndBody}`)
  const where = audienceQuery || 'them'
  const scriptedReply = channel === 'whatsapp'
    ? `Here is a WhatsApp draft for ${where}. It is not sent until you confirm in the dialog.`
    : `Here is the ${channel === 'email' ? 'email' : 'SMS'} draft for ${where}. Email and SMS are not sent from this screen.`
  return {
    proposal: { type: 'draft', audienceQuery, channel, body },
    scriptedReply,
  }
}

const INTRO = 'I can look up a student, add someone to a group, or draft a message. Talk with the mic or type. Nothing is sent or changed until you confirm it on screen.'

// Turns a staff message into a read or a proposal. Proposals never carry a
// flag that would send a message or change a record; the homepage asks for
// a separate confirmation before it calls those existing actions.
export function planStaffMessage(text: string): AssistantPlan {
  const message = text.replace(/\s+/g, ' ').trim().replace(/\s+(please|thanks|thank you)[.?!]*$/i, '')
  if (!message) return { proposal: null, scriptedReply: INTRO }

  const add = message.match(/^(?:please\s+)?(?:add|put|place)\s+(.+?)\s+(?:in|into|to)\s+(?:the\s+)?(?:group\s+)?(.+?)\s*[.?!]?$/i)
  if (add) {
    const studentQuery = tidy(add[1])
    const groupQuery = tidy(add[2].replace(/^(?:the\s+)?group\s+/i, ''))
    if (studentQuery.length >= 2 && groupQuery.length >= 2) {
      return {
        proposal: { type: 'add-to-group', studentQuery, groupQuery },
        scriptedReply: `I can add ${studentQuery} to ${groupQuery} after you confirm. Nothing has been changed.`,
      }
    }
  }

  const draft = message.match(/^(?:please\s+)?(?:draft|write|compose)\s+(?:an?\s+)?(?:(email|sms|text message|whatsapp)\s+)?(?:message\s+)?(?:to\s+|for\s+)?(.+)$/i)
  if (draft) {
    const planned = draftPlan(draft[2], draft[1] || '')
    if (planned) return planned
  }

  const addressed = message.match(/^(?:please\s+)?(email|sms|text message|whatsapp)\s+(?:message\s+|text\s+)?(?:to\s+)?(.+)$/i)
  if (addressed) {
    const planned = draftPlan(addressed[2], addressed[1])
    if (planned) return planned
  }

  const messageTo = message.match(/^(?:please\s+)?(?:message|text)\s+(?:to\s+)?(.+)$/i)
  if (messageTo) {
    const planned = draftPlan(messageTo[1], message)
    if (planned) return planned
  }

  const lookup = message.match(/^(?:please\s+)?(?:look\s*up|find|search(?:\s+for)?|who\s+is|show(?:\s+me)?)\s+(?:the\s+)?(?:student\s+)?(.+?)\s*[.?!]?$/i)
  if (lookup) {
    const query = tidy(lookup[1])
    if (query.length >= 2) {
      return {
        proposal: { type: 'lookup', query },
        scriptedReply: `I'll look up “${query}”.`,
      }
    }
  }

  return { proposal: null, scriptedReply: INTRO }
}

export function scriptedReplyForResults(plan: AssistantPlan, count: number): string {
  const proposal = plan.proposal
  if (proposal?.type === 'lookup') {
    if (count === 0) return `I didn't find a student matching “${proposal.query}”.`
    const noun = count === 1 ? 'match' : 'matches'
    return `I found ${count} ${noun} for “${proposal.query}”.`
  }
  return plan.scriptedReply
}
