import assert from 'node:assert/strict'
import { execSync } from 'node:child_process'
import { readFileSync } from 'node:fs'
import { closeSync, mkdtempSync, openSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { before, test } from 'node:test'
import { fileURLToPath } from 'node:url'
import { NextRequest } from 'next/server'
import type { ingestGroupMembershipNotice as Ingest } from './group-join-sync'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..')
const dbDir = mkdtempSync(path.join(tmpdir(), 'group-join-'))
closeSync(openSync(path.join(dbDir, 'test.db'), 'w'))
process.env.DATABASE_URL = `file:${path.join(dbDir, 'test.db')}`

const GROUP = '120363000111@g.us'
const OTHER = '120363000222@g.us'
const waCalls: string[] = []
const waState = {
  client: {
    async getChatById(id: string) {
      waCalls.push(`getChatById:${id}`)
      throw new Error(`unexpected WhatsApp chat fetch for ${id}`)
    },
    async getContactById(id: string) {
      waCalls.push(`getContactById:${id}`)
      throw new Error(`unexpected WhatsApp contact fetch for ${id}`)
    },
    async getContactLidAndPhone(ids: string[]) {
      waCalls.push(`getContactLidAndPhone:${ids.join(',')}`)
      throw new Error('unexpected LID fetch')
    },
  },
  qr: null,
  isConnected: true,
  isConnecting: false,
  groupsCache: [] as unknown[],
  lastGroupSync: 0,
  events: [] as unknown[],
  intentionalDisconnect: false,
}

let ingest: typeof Ingest
let prisma: typeof import('../db').prisma
let groupRoute: typeof import('../../app/api/groups/[groupId]/route')
let participantsRoute: typeof import('../../app/api/groups/participants/route')

before(async () => {
  execSync('npx prisma db push --skip-generate --accept-data-loss', {
    cwd: root,
    env: process.env,
    stdio: 'pipe',
  })
  Object.assign(globalThis, { whatsappState: waState })
  const sync = await import('./group-join-sync')
  ingest = sync.ingestGroupMembershipNotice
  prisma = (await import('../db')).prisma
  groupRoute = await import('../../app/api/groups/[groupId]/route')
  participantsRoute = await import('../../app/api/groups/participants/route')
  assert.equal(waCalls.length, 0)
})

async function reset() {
  waCalls.length = 0
  await prisma.classSignature.deleteMany()
  await prisma.attendanceRecord.deleteMany()
  await prisma.attendanceSheet.deleteMany()
  await prisma.groupMember.deleteMany()
  await prisma.groupInvite.deleteMany()
  await prisma.contact.deleteMany()
  await prisma.group.deleteMany()
}

async function seedGroup(id: string, name = 'Class 5 - Evening') {
  await prisma.group.create({
    data: {
      id,
      name,
      moduleNumber: 4,
      vehicleType: 'car',
      lastSynced: new Date(0),
      participantCount: 0,
    },
  })
}

function groupRequest(groupId: string, query: string) {
  return new NextRequest(`http://localhost/api/groups/${encodeURIComponent(groupId)}?${query}`)
}

async function delay(ms: number) {
  await new Promise(resolve => setTimeout(resolve, ms))
}

test('a phone join does not ask WhatsApp who they are', async () => {
  let maps = 0
  let lookups = 0
  const sync = await import('./group-join-sync')
  const identity = await sync.resolveJoinerIdentity('5145551114@c.us', {
    mapLidToPhone: async () => { maps += 1; return null },
    lookupContact: async () => { lookups += 1; return null },
  })
  assert.equal(identity?.phone, '15145551114')
  assert.equal(maps, 0)
  assert.equal(lookups, 0)
  assert.deepEqual(sync.recipientJidsFromNotice({
    recipientIds: [{ user: '15145551114', server: 'c.us' }],
    author: '120363000111@g.us',
  }), ['15145551114@c.us'])
  assert.deepEqual(sync.recipientJidsFromNotice({ author: '120363000111@g.us', recipientIds: [] }), [])
})

test('a mapped LID does not fall through to a contact lookup', async () => {
  let lookups = 0
  const sync = await import('./group-join-sync')
  const identity = await sync.resolveJoinerIdentity('99999999999999@lid', {
    mapLidToPhone: async () => '5145552222@c.us',
    lookupContact: async () => { lookups += 1; return { number: '15145550000', name: 'Wrong' } },
  })
  assert.equal(identity?.phone, '15145552222')
  assert.equal(lookups, 0)

  const echoed = await sync.resolveJoinerIdentity('99999999999999@lid', {
    mapLidToPhone: async () => '99999999999999',
    lookupContact: async () => ({ number: '5145553333', name: 'Via Contact', pushname: 'Via' }),
  })
  assert.equal(echoed?.phone, '15145553333')
  assert.equal(echoed?.whatsappName, 'Via Contact')
})

test('joining with or without a leading 1 keeps the saved name and marks the invite', async () => {
  await reset()
  await seedGroup(GROUP)
  await seedGroup(OTHER, 'Other class')
  await prisma.contact.create({
    data: { id: '5145551114@c.us', phone: '5145551114', name: 'Sandeep Singh', pushName: 'Sandy' },
  })
  await prisma.groupInvite.create({
    data: { groupId: GROUP, phone: '15145551114', name: 'Sandeep Singh', status: 'pending' },
  })
  await prisma.groupInvite.create({
    data: { groupId: OTHER, phone: '5145551114', name: 'Sandeep Singh', status: 'pending' },
  })
  await prisma.groupInvite.create({
    data: { groupId: GROUP, phone: '5145559999', name: 'Still Waiting', status: 'pending' },
  })
  const sheet = await prisma.attendanceSheet.create({ data: { groupId: GROUP, name: 'Sheet' } })
  await prisma.attendanceRecord.create({
    data: { attendanceSheetId: sheet.id, contactId: '5145551114@c.us', status: 'present' },
  })
  await prisma.classSignature.create({
    data: {
      eventId: 'evt-1',
      studentPhone: '5145551114',
      studentName: 'Sandeep Singh',
      signatureDataUrl: 'data:image/png;base64,abc',
    },
  })

  let maps = 0
  let lookups = 0
  const outcome = await ingest('join', {
    chatId: GROUP,
    recipientIds: ['15145551114@c.us'],
  }, {
    mapLidToPhone: async () => { maps += 1; return null },
    lookupContact: async () => { lookups += 1; return null },
  })
  assert.equal(maps, 0)
  assert.equal(lookups, 0)

  assert.equal(outcome.joiners.length, 1)
  assert.equal(outcome.joiners[0].contactId, '5145551114@c.us')
  assert.equal(outcome.joiners[0].invitesJoined, 1)

  const sync = await import('./group-join-sync')
  const renamed = await sync.applyGroupJoins(GROUP, [{
    jid: '15145551114@c.us',
    phone: '15145551114',
    whatsappName: 'Sandeep Singh #1114',
    pushName: 'Not Sandy',
  }])
  assert.equal(renamed[0].namePreserved, true)
  assert.equal(renamed[0].createdMember, false)
  const contacts = await prisma.contact.findMany()
  assert.equal(contacts.length, 1)
  assert.equal(contacts[0].name, 'Sandeep Singh')
  assert.equal(contacts[0].pushName, 'Sandy')
  const members = await prisma.groupMember.findMany({ where: { groupId: GROUP } })
  assert.deepEqual(members.map(member => member.contactId), ['5145551114@c.us'])
  assert.equal(members[0].phone, '5145551114')
  const invites = await prisma.groupInvite.findMany({ orderBy: { phone: 'asc' } })
  assert.equal(invites.find(invite => invite.groupId === GROUP && invite.phone === '15145551114')?.status, 'joined')
  assert.equal(invites.find(invite => invite.groupId === OTHER)?.status, 'pending')
  assert.equal(invites.find(invite => invite.phone === '5145559999')?.status, 'pending')
  assert.equal((await prisma.attendanceRecord.findFirst())?.status, 'present')
  assert.equal(await prisma.classSignature.count(), 1)
  assert.equal((await prisma.group.findUnique({ where: { id: GROUP } }))?.participantCount, 1)
})

test('a resolved LID reuses the invite name and does not create a second contact', async () => {
  await reset()
  await seedGroup(GROUP)
  await prisma.groupInvite.create({
    data: { groupId: GROUP, phone: '5145552222', name: 'Amina Khan', status: 'unsent' },
  })
  let lookups = 0
  const outcome = await ingest('join', {
    chatId: GROUP,
    id: { _serialized: 'notice-1' },
    recipientIds: ['88888888888888@lid'],
  }, {
    mapLidToPhone: async () => '15145552222',
    lookupContact: async () => { lookups += 1; return { name: 'Amina K #9', number: '15145552222' } },
  })
  assert.equal(lookups, 0)
  assert.equal(outcome.joiners[0].contactId, '15145552222@c.us')
  const contact = await prisma.contact.findUnique({ where: { id: '15145552222@c.us' } })
  assert.equal(contact?.name, 'Amina Khan')
  assert.equal(await prisma.contact.count(), 1)
  assert.equal((await prisma.groupInvite.findFirst())?.status, 'joined')
  assert.equal(await prisma.groupMember.count(), 1)
})

test('an unresolved LID is added alone and does not clear other invites', async () => {
  await reset()
  await seedGroup(GROUP)
  await prisma.groupInvite.create({
    data: { groupId: GROUP, phone: '5145553333', name: 'Someone Else', status: 'pending' },
  })
  await ingest('join', {
    chatId: GROUP,
    recipientIds: ['77777777777777@lid'],
  }, {
    mapLidToPhone: async () => null,
    lookupContact: async () => null,
  })
  const members = await prisma.groupMember.findMany()
  assert.equal(members.length, 1)
  assert.equal(members[0].contactId, '77777777777777@lid')
  assert.equal((await prisma.groupInvite.findFirst())?.status, 'pending')
  const again = await ingest('join', {
    chatId: GROUP,
    recipientIds: ['77777777777777@lid'],
  }, { mapLidToPhone: async () => null })
  assert.equal(again.joiners[0].createdMember, false)
  assert.equal(await prisma.groupMember.count(), 1)
  assert.equal(await prisma.contact.count(), 1)
})

test('a repeat join does not duplicate a member or clear the staff flag', async () => {
  await reset()
  await seedGroup(GROUP)
  await prisma.contact.create({
    data: { id: '15145554444@c.us', phone: '15145554444', name: 'Staff Teacher' },
  })
  await prisma.groupMember.create({
    data: {
      groupId: GROUP,
      contactId: '15145554444@c.us',
      phone: '15145554444',
      isAdmin: true,
      isSuperAdmin: false,
    },
  })
  const outcome = await ingest('join', {
    chatId: GROUP,
    recipientIds: ['5145554444@c.us'],
  }, {})
  assert.equal(outcome.joiners[0].createdContact, false)
  assert.equal(outcome.joiners[0].createdMember, false)
  assert.equal(outcome.joiners[0].contactId, '15145554444@c.us')
  const member = await prisma.groupMember.findFirst()
  assert.equal(member?.isAdmin, true)
  assert.equal(await prisma.groupMember.count(), 1)
  assert.equal((await prisma.contact.findFirst())?.name, 'Staff Teacher')
})

test('leaving removes that membership and leaves attendance, signatures, and other groups', async () => {
  await reset()
  await seedGroup(GROUP)
  await seedGroup(OTHER, 'Other class')
  await prisma.contact.create({
    data: { id: '5145551114@c.us', phone: '5145551114', name: 'Sandeep Singh' },
  })
  await prisma.groupMember.createMany({
    data: [
      { groupId: GROUP, contactId: '5145551114@c.us', phone: '5145551114' },
      { groupId: OTHER, contactId: '5145551114@c.us', phone: '15145551114' },
    ],
  })
  const sheet = await prisma.attendanceSheet.create({ data: { groupId: GROUP, name: 'Sheet' } })
  await prisma.attendanceRecord.create({
    data: { attendanceSheetId: sheet.id, contactId: '5145551114@c.us', status: 'present' },
  })
  await prisma.classSignature.create({
    data: {
      eventId: 'evt-1',
      studentPhone: '15145551114',
      studentName: 'Sandeep Singh',
      signatureDataUrl: 'data:image/png;base64,abc',
    },
  })

  const removed = await ingest('leave', {
    chatId: GROUP,
    recipientIds: ['15145551114@c.us'],
  })
  assert.equal(removed.removed, 1)
  assert.equal(await prisma.groupMember.count({ where: { groupId: GROUP } }), 0)
  assert.equal(await prisma.groupMember.count({ where: { groupId: OTHER } }), 1)
  assert.equal(await prisma.contact.count(), 1)
  assert.equal((await prisma.attendanceRecord.findFirst())?.status, 'present')
  assert.equal(await prisma.classSignature.count(), 1)
  assert.equal((await prisma.group.findUnique({ where: { id: GROUP } }))?.participantCount, 0)
})

test('an untracked group is ignored', async () => {
  await reset()
  const outcome = await ingest('join', {
    chatId: '120363000999@g.us',
    recipientIds: ['15145551114@c.us'],
  })
  assert.deepEqual(outcome.joiners, [])
  assert.equal(await prisma.contact.count(), 0)
})

test('database polls do not fetch the WhatsApp roster and Refresh does', async () => {
  await reset()
  await seedGroup(GROUP)
  await prisma.contact.create({
    data: { id: '5145551114@c.us', phone: '5145551114', name: 'Sandeep Singh' },
  })
  await prisma.groupInvite.create({
    data: { groupId: GROUP, phone: '15145551114', name: 'Sandeep Singh', status: 'pending' },
  })
  await ingest('join', { chatId: GROUP, recipientIds: ['15145551114@c.us'] })

  const poll = await groupRoute.GET(
    groupRequest(GROUP, 'dbOnly=true'),
    { params: Promise.resolve({ groupId: GROUP }) },
  )
  const pollBody = await poll.json()
  assert.equal(poll.status, 200)
  assert.equal(pollBody.participants.length, 1)
  assert.equal(pollBody.participants[0].name, 'Sandeep Singh')
  assert.equal(pollBody.pendingInvites.length, 0)
  await delay(150)
  assert.equal(waCalls.length, 0)

  const studentsPoll = await participantsRoute.GET(
    new NextRequest('http://localhost/api/groups/participants?courseOnly=true&dbOnly=true'),
  )
  const studentsBody = await studentsPoll.json()
  assert.equal(studentsBody.participants.length, 1)
  assert.equal(studentsBody.participants[0].name, 'Sandeep Singh')
  assert.equal(studentsBody.pendingInvites.length, 0)
  await delay(150)
  assert.equal(waCalls.length, 0)

  await prisma.groupMember.deleteMany()
  const emptyPoll = await participantsRoute.GET(
    new NextRequest('http://localhost/api/groups/participants?courseOnly=true&dbOnly=true'),
  )
  const emptyBody = await emptyPoll.json()
  assert.deepEqual(emptyBody.participants, [])
  await delay(150)
  assert.equal(waCalls.length, 0)
  await ingest('join', { chatId: GROUP, recipientIds: ['15145551114@c.us'] })

  const refresh = await groupRoute.GET(
    groupRequest(GROUP, 'refresh=true'),
    { params: Promise.resolve({ groupId: GROUP }) },
  )
  assert.equal(refresh.status, 200)
  assert.ok(waCalls.some(call => call.startsWith('getChatById:')))

  waCalls.length = 0
  const studentsSync = participantsRoute.GET(
    new NextRequest('http://localhost/api/groups/participants?courseOnly=true'),
  )
  const started = Date.now()
  while (waCalls.length === 0 && Date.now() - started < 2000) await delay(20)
  assert.ok(waCalls.some(call => call.startsWith('getChatById:')))
  await studentsSync
})

test('group and students pages poll the database and only Refresh resyncs', () => {
  const groupPage = readFileSync(new URL('../../app/groups/[groupId]/page.tsx', import.meta.url), 'utf8')
  const groupReads = [...groupPage.matchAll(/\/api\/groups\/\$\{encodeURIComponent\(groupId\)\}\?([^`$]+)/g)].map(match => match[1])
  assert.deepEqual(groupReads, ['dbOnly=true', 'refresh=true'])
  assert.match(groupPage, /refetchInterval: isResyncing \? false : 5_000/)
  const resyncStart = groupPage.indexOf('const resyncGroupFromWhatsApp')
  assert.match(groupPage.slice(resyncStart, resyncStart + 500), /\?refresh=true/)

  const studentsPage = readFileSync(new URL('../../app/students/page.tsx', import.meta.url), 'utf8')
  const studentsStart = studentsPage.indexOf("queryKey: ['groups', 'participants', 'courseOnly']")
  const studentsQuery = studentsPage.slice(studentsStart, studentsStart + 900)
  assert.match(studentsQuery, /\/api\/groups\/participants\?courseOnly=true&dbOnly=true/)
  assert.match(studentsQuery, /refetchInterval:\s*5_000/)
  assert.doesNotMatch(studentsQuery, /\/api\/groups\/participants\?courseOnly=true['"`]/)
})
