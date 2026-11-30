// Shared shapes for the student/group lookup in ./lookup.ts, which backs the
// agent's find_students and list_groups tools.
//
// This file used to also carry the old assistant's conversation state — its
// task, waiting, session and turn types went with conversation.ts when the
// hand-written intent matcher was replaced by the tool-calling agent in
// src/lib/agent. The agent's own types live in src/lib/agent/types.ts.

export type StudentCard = {
  id: string
  name: string
  phone: string | null
  detail: string
  source: 'school' | 'local' | 'contact'
  /** Profile photo only. Signatures and ID scans are never included. */
  image?: string | null
  href?: string | null
}

export type GroupHit = {
  id: string
  name: string
  vehicleType: string
  participantCount: number
}

export type StudentHit = StudentCard & { email: string | null; href: string | null }
