export type AssistantChannel = 'whatsapp' | 'email' | 'sms'

export type AssistantProposal =
  | { type: 'lookup'; query: string }
  | { type: 'add-to-group'; studentQuery: string; groupQuery: string }
  | { type: 'draft'; audienceQuery: string; channel: AssistantChannel; body: string }

export type StudentHit = {
  id: string
  name: string
  phone: string | null
  email: string | null
  detail: string
  href: string | null
  source: 'school' | 'local' | 'contact'
}

export type GroupHit = {
  id: string
  name: string
  vehicleType: string
  participantCount: number
}

export type AssistantChatResponse = {
  reply: string
  source: 'openrouter' | 'scripted'
  proposal: AssistantProposal | null
  students: StudentHit[]
  groups: GroupHit[]
}
