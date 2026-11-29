import type { Prisma } from '@prisma/client'
import { prisma } from '@/lib/db'
import { normalizeNorthAmericanPhone } from '@/lib/phone-normalize'

type RosterDb = Prisma.TransactionClient

// A WhatsApp group_join / group_leave notice names the people who changed.
// Recording that one change is enough for the roster to update. Calling
// getGroupParticipants here would look up every member and is what makes a
// full Refresh slow (and what can throttle the linked session).

export interface GroupMembershipNotice {
  id?: unknown
  chatId?: string
  author?: unknown
  recipientIds?: unknown
  timestamp?: number
}

export interface JoinerLookupDeps {
  /** Map one `@lid` to a phone JID or digits. Not used for `@c.us`. */
  mapLidToPhone?: (lid: string) => Promise<string | null | undefined>
  /**
   * One contact lookup, used only when a LID still has no phone.
   * Must not enumerate the group.
   */
  lookupContact?: (jid: string) => Promise<{
    number?: string | null
    name?: string | null
    pushname?: string | null
  } | null | undefined>
}

export interface IncrementalMember {
  /** Raw WhatsApp id, for example `15145551234@c.us` or `123@lid`. */
  jid: string
  /** Digits when known. Null when a LID could not be mapped to a phone. */
  phone: string | null
  /** WhatsApp address-book name. Never replaces a name already saved on the contact. */
  whatsappName?: string | null
  pushName?: string | null
}

export interface GroupJoinResult {
  jid: string
  contactId: string
  phone: string
  createdContact: boolean
  createdMember: boolean
  invitesJoined: number
  namePreserved: boolean
}

const INDIVIDUAL_JID = /@(c\.us|lid|s\.whatsapp\.net)$/

/** A stored or incoming number we can match on. NANP numbers are canonical 11-digit. */
export function usablePhone(value: string | null | undefined): string | null {
  if (!value) return null
  const withoutJid = value.trim().replace(/@[A-Za-z0-9.]+$/, '')
  const normalized = normalizeNorthAmericanPhone(withoutJid)
  if (normalized) return normalized.digits
  const digits = withoutJid.replace(/\D/g, '')
  if (digits.length >= 10 && digits.length <= 15) return digits
  return null
}

/** 10- and 11-digit forms of one number, so a leading 1 does not miss a row. */
export function phoneLookupVariants(phone: string | null | undefined): string[] {
  const digits = usablePhone(phone)
  if (!digits) return []
  const variants = new Set<string>([digits])
  const normalized = normalizeNorthAmericanPhone(digits)
  if (normalized) {
    variants.add(normalized.digits)
    variants.add(normalized.last10)
  } else if (digits.length === 11 && digits.startsWith('1')) {
    variants.add(digits.slice(1))
  } else if (digits.length === 10) {
    variants.add(`1${digits}`)
  }
  return [...variants]
}

export function phonesReferToSamePerson(
  a: string | null | undefined,
  b: string | null | undefined,
): boolean {
  const left = usablePhone(a)
  const right = usablePhone(b)
  if (!left || !right) return false
  if (left === right) return true
  const leftNanp = normalizeNorthAmericanPhone(left)
  const rightNanp = normalizeNorthAmericanPhone(right)
  if (leftNanp && rightNanp) return leftNanp.last10 === rightNanp.last10
  const strip = (digits: string) => (digits.length === 11 && digits.startsWith('1') ? digits.slice(1) : digits)
  const strippedLeft = strip(left)
  return strippedLeft.length >= 10 && strippedLeft === strip(right)
}

function asJid(value: unknown): string {
  if (typeof value === 'string') return value.trim()
  if (!value || typeof value !== 'object') return ''
  const record = value as { _serialized?: unknown; user?: unknown; server?: unknown }
  if (typeof record._serialized === 'string') return record._serialized.trim()
  if (typeof record.user === 'string' && typeof record.server === 'string') {
    return `${record.user}@${record.server}`
  }
  return ''
}

function isIndividualJid(jid: string): boolean {
  return INDIVIDUAL_JID.test(jid)
}

function isDirectPhoneJid(jid: string): boolean {
  return jid.endsWith('@c.us') || jid.endsWith('@s.whatsapp.net')
}

export function contactLookupIds(jid: string, phone: string | null): string[] {
  const ids = new Set<string>()
  if (jid) ids.add(jid)
  if (jid.endsWith('@s.whatsapp.net')) ids.add(`${jid.split('@')[0]}@c.us`)
  const phoneSource = usablePhone(phone) || (isDirectPhoneJid(jid) ? usablePhone(jid) : null)
  for (const variant of phoneLookupVariants(phoneSource)) {
    ids.add(`${variant}@c.us`)
    ids.add(`${variant}@s.whatsapp.net`)
  }
  return [...ids]
}

export function recipientJidsFromNotice(notification: GroupMembershipNotice): string[] {
  const raw = Array.isArray(notification.recipientIds) ? notification.recipientIds : []
  const jids = [...new Set(raw.map(asJid).filter(isIndividualJid))]
  if (jids.length > 0) return jids
  const author = asJid(notification.author)
  return isIndividualJid(author) ? [author] : []
}

export function noticeEventId(notification: GroupMembershipNotice): string {
  const id = notification.id
  if (typeof id === 'string') return id
  if (id && typeof id === 'object' && '_serialized' in id) {
    const serialized = (id as { _serialized?: unknown })._serialized
    if (typeof serialized === 'string') return serialized
  }
  return ''
}

export async function resolveJoinerIdentity(
  jid: string,
  deps: JoinerLookupDeps = {},
): Promise<IncrementalMember | null> {
  const normalized = asJid(jid)
  if (!isIndividualJid(normalized)) return null

  // A phone JID already identifies the person. Do not call WhatsApp.
  if (isDirectPhoneJid(normalized)) {
    return { jid: normalized, phone: usablePhone(normalized), whatsappName: null, pushName: null }
  }

  let phone: string | null = null
  let whatsappName: string | null = null
  let pushName: string | null = null
  const lidUser = normalized.split('@')[0] || ''

  if (deps.mapLidToPhone) {
    try {
      phone = usablePhone(await deps.mapLidToPhone(normalized))
    } catch (error) {
      console.warn(`[group-join] LID map failed for ${normalized}:`, error)
    }
  }

  // A mapping that echoes the LID is not a phone and must not create a second contact.
  if (phone && phone.replace(/\D/g, '') === lidUser.replace(/\D/g, '')) phone = null

  if (!phone && deps.lookupContact) {
    try {
      const contact = await deps.lookupContact(normalized)
      phone = usablePhone(contact?.number)
      whatsappName = contact?.name?.trim() || null
      pushName = contact?.pushname?.trim() || null
      if (phone && phone.replace(/\D/g, '') === lidUser.replace(/\D/g, '')) phone = null
    } catch (error) {
      console.warn(`[group-join] Contact lookup failed for ${normalized}:`, error)
    }
  }

  return { jid: normalized, phone, whatsappName, pushName }
}

export async function ingestGroupMembershipNotice(
  kind: 'join' | 'leave',
  notification: GroupMembershipNotice,
  deps: JoinerLookupDeps = {},
): Promise<{ joiners: GroupJoinResult[]; removed: number }> {
  const groupId = notification.chatId || ''
  if (!groupId.endsWith('@g.us')) return { joiners: [], removed: 0 }

  const members: IncrementalMember[] = []
  for (const jid of recipientJidsFromNotice(notification)) {
    const identity = await resolveJoinerIdentity(jid, deps)
    if (identity) members.push(identity)
  }

  if (kind === 'join') {
    return { joiners: await applyGroupJoins(groupId, members), removed: 0 }
  }
  return { joiners: [], removed: await applyGroupLeaves(groupId, members) }
}

type ContactRow = {
  id: string
  phone: string
  name: string | null
  pushName: string | null
}

function chooseContact(
  contacts: ContactRow[],
  memberContactIds: Set<string>,
  canonicalId: string | null,
): ContactRow | null {
  if (contacts.length === 0) return null
  const score = (contact: ContactRow) => {
    let value = 0
    // Reuse the row already on this group's roster so a LID and a phone JID
    // for the same person do not become two members.
    if (memberContactIds.has(contact.id)) value += 1000
    if (contact.name?.trim()) value += 100
    if (canonicalId && contact.id === canonicalId) value += 20
    if (contact.id.endsWith('@c.us')) value += 10
    if (contact.id.endsWith('@lid')) value -= 10
    return value
  }
  return [...contacts].sort((a, b) => score(b) - score(a) || a.id.localeCompare(b.id))[0]
}

async function candidatesFor(db: RosterDb, groupId: string, jid: string, phone: string | null): Promise<{
  contacts: ContactRow[]
  memberContactIds: Set<string>
}> {
  const ids = contactLookupIds(jid, phone)
  const phones = phoneLookupVariants(phone)
  const contactOr = [
    ...(ids.length ? [{ id: { in: ids } }] : []),
    ...(phones.length ? [{ phone: { in: phones } }] : []),
  ]
  const memberOr = [
    ...(ids.length ? [{ contactId: { in: ids } }] : []),
    ...(phones.length ? [{ phone: { in: phones } }] : []),
  ]

  const [contacts, memberships] = await Promise.all([
    contactOr.length
      ? db.contact.findMany({
        where: { OR: contactOr },
        select: { id: true, phone: true, name: true, pushName: true },
      })
      : Promise.resolve([]),
    memberOr.length
      ? db.groupMember.findMany({
        where: { groupId, OR: memberOr },
        select: { contactId: true, contact: { select: { id: true, phone: true, name: true, pushName: true } } },
      })
      : Promise.resolve([]),
  ])

  const byId = new Map<string, ContactRow>()
  for (const contact of contacts) byId.set(contact.id, contact)
  for (const membership of memberships) byId.set(membership.contact.id, membership.contact)
  return {
    contacts: [...byId.values()],
    memberContactIds: new Set(memberships.map(membership => membership.contactId)),
  }
}

async function applyOneJoin(groupId: string, member: IncrementalMember): Promise<GroupJoinResult | null> {
  const jid = asJid(member.jid)
  if (!isIndividualJid(jid)) return null
  const phone = usablePhone(member.phone)

  return prisma.$transaction(async (tx) => {
    const { contacts, memberContactIds } = await candidatesFor(tx, groupId, jid, phone)
    const canonicalId = phone ? `${phone}@c.us` : null
    const chosen = chooseContact(contacts, memberContactIds, canonicalId)
    const contactId = chosen?.id || canonicalId || jid
    const before = chosen?.id === contactId
      ? chosen
      : await tx.contact.findUnique({
        where: { id: contactId },
        select: { id: true, phone: true, name: true, pushName: true },
      })

    const matchPhone = phone || usablePhone(before?.phone) || usablePhone(chosen?.phone)
    const pending = matchPhone
      ? await tx.groupInvite.findMany({
        where: { groupId, status: { in: ['unsent', 'pending'] } },
      })
      : []
    const matchedInvites = matchPhone
      ? pending.filter(invite => phonesReferToSamePerson(invite.phone, matchPhone))
      : []
    const inviteName = matchedInvites.map(invite => invite.name?.trim()).find(Boolean) || ''
    const savedName = before?.name?.trim() || ''
    const siblingName = contacts
      .filter(contact => contact.id !== contactId)
      .map(contact => contact.name?.trim() || '')
      .find(Boolean) || ''
    const whatsappName = member.whatsappName?.trim() || ''
    // Platform name, then a name already stored for this phone, then the
    // invite, and only then the WhatsApp address book. A sync used to replace
    // "Sandeep Singh" with "Sandeep Singh #1114".
    const fillName = savedName || siblingName || inviteName || whatsappName
    const storedPhone = usablePhone(before?.phone) || phone || jid.split('@')[0]?.replace(/\D/g, '') || jid
    // Keep a phone that is already on the contact. Rewriting 514… to 1514…
    // would change the roster key without being a different person.
    const existingDigits = (before?.phone || '').replace(/\D/g, '')
    const memberPhone = (usablePhone(existingDigits) ? existingDigits : '') || phone || storedPhone

    await tx.contact.upsert({
      where: { id: contactId },
      update: {
        lastSynced: new Date(),
        ...(savedName || !fillName ? {} : { name: fillName }),
        ...(before?.pushName || !member.pushName ? {} : { pushName: member.pushName }),
        ...(usablePhone(before?.phone) || !phone ? {} : { phone }),
      },
      create: {
        id: contactId,
        phone: storedPhone,
        name: inviteName || siblingName || whatsappName || null,
        pushName: member.pushName || null,
      },
    })

    const existingMember = await tx.groupMember.findUnique({
      where: { groupId_contactId: { groupId, contactId } },
      select: { id: true },
    })
    await tx.groupMember.upsert({
      where: { groupId_contactId: { groupId, contactId } },
      update: { phone: memberPhone },
      create: {
        groupId,
        contactId,
        phone: memberPhone,
        isAdmin: false,
        isSuperAdmin: false,
      },
    })

    if (matchedInvites.length > 0) {
      await tx.groupInvite.updateMany({
        where: { id: { in: matchedInvites.map(invite => invite.id) } },
        data: { status: 'joined', joinedAt: new Date() },
      })
    }

    const participantCount = await tx.groupMember.count({ where: { groupId } })
    await tx.group.update({ where: { id: groupId }, data: { participantCount } })

    console.log(`[group-join] ${memberPhone} joined ${groupId} as ${contactId}`)
    return {
      jid,
      contactId,
      phone: memberPhone,
      createdContact: !before,
      createdMember: !existingMember,
      invitesJoined: matchedInvites.length,
      namePreserved: Boolean(savedName) && Boolean(whatsappName) && savedName !== whatsappName,
    }
  })
}

export async function applyGroupJoins(groupId: string, members: IncrementalMember[]): Promise<GroupJoinResult[]> {
  const group = await prisma.group.findUnique({ where: { id: groupId }, select: { id: true } })
  if (!group) {
    console.warn(`[group-join] Ignoring join for untracked group ${groupId}`)
    return []
  }

  const results: GroupJoinResult[] = []
  for (const member of members) {
    try {
      const result = await applyOneJoin(groupId, member)
      if (result) results.push(result)
    } catch (error) {
      console.error(`[group-join] Failed to record ${member.jid} in ${groupId}:`, error)
    }
  }
  return results
}

export async function applyGroupLeaves(groupId: string, members: IncrementalMember[]): Promise<number> {
  const group = await prisma.group.findUnique({ where: { id: groupId }, select: { id: true } })
  if (!group) return 0

  let removed = 0
  for (const member of members) {
    const jid = asJid(member.jid)
    if (!isIndividualJid(jid)) continue
    const phone = usablePhone(member.phone)
    try {
      const { contacts, memberContactIds } = await candidatesFor(prisma, groupId, jid, phone)
      const ids = new Set(contactLookupIds(jid, phone))
      for (const contactId of memberContactIds) ids.add(contactId)
      const chosen = chooseContact(contacts, memberContactIds, phone ? `${phone}@c.us` : null)
      if (chosen) ids.add(chosen.id)
      const phones = phoneLookupVariants(phone || chosen?.phone)
      const or = [
        ...(ids.size ? [{ contactId: { in: [...ids] } }] : []),
        ...(phones.length ? [{ phone: { in: phones } }] : []),
      ]
      if (or.length === 0) continue
      // Membership only. Attendance, signatures, and the contact row stay.
      const result = await prisma.groupMember.deleteMany({
        where: { groupId, OR: or },
      })
      removed += result.count
    } catch (error) {
      console.error(`[group-leave] Failed to remove ${jid} from ${groupId}:`, error)
    }
  }

  const participantCount = await prisma.groupMember.count({ where: { groupId } })
  await prisma.group.update({ where: { id: groupId }, data: { participantCount } }).catch(() => {})
  if (removed > 0) console.log(`[group-leave] Removed ${removed} member row(s) from ${groupId}`)
  return removed
}
