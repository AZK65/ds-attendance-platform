export type AssistantLanguage = 'ur' | 'en'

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

export type AssistantTask = 'certificate' | 'add_to_group' | 'whatsapp' | 'lookup' | 'invoices' | 'classes' | 'leads' | 'groups'

export type Waiting = 'which_student' | 'certificate_type' | 'which_group' | 'message_body' | 'confirm'

export type PendingAction = {
  action: 'create_certificate' | 'add_to_group' | 'send_whatsapp'
  args: Record<string, string>
}

export type AssistantSession = {
  task: AssistantTask | null
  waiting: Waiting | null
  candidates: StudentCard[]
  student: StudentCard | null
  certificateType: 'phase1' | 'full' | null
  groupQuery: string
  groupId: string
  groupName: string
  message: string
  pending: PendingAction | null
}

export type AssistantChoice = { id: string; label: string }

export type AssistantTurn = {
  text: string
  language: AssistantLanguage
  students: StudentCard[]
  choices: AssistantChoice[]
  confirmation: PendingAction | null
  session: AssistantSession
  searchQuery: string | null
}

export function emptySession(): AssistantSession {
  return {
    task: null,
    waiting: null,
    candidates: [],
    student: null,
    certificateType: null,
    groupQuery: '',
    groupId: '',
    groupName: '',
    message: '',
    pending: null,
  }
}
