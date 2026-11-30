import { NextRequest } from 'next/server'
import { promises as fs } from 'fs'
import path from 'path'
import { POST as saveStudent } from '@/app/api/students/route'
import { POST as nextCertificateNumber } from '@/app/api/certificate/next-number/route'
import { POST as regenerateCertificate } from '@/app/api/certificate/regenerate/route'
import { prisma } from '@/lib/db'
import { activeInvoiceWhere } from '@/lib/invoice-deleted'
import { loadStudentCalendarHistory } from '@/lib/student-calendar-history'
import { findBestLocalStudent } from '@/lib/local-student-lookup'
import { certificateStudentMatches } from './certificate-safety'
import {
  addParticipantToGroup,
  checkWhatsAppNumber,
  getWhatsAppState,
  recordGroupInvite,
  sendMessageToGroup,
  sendPrivateMessage,
} from '@/lib/whatsapp/client'
import { listAssistantGroups } from './lookup'
import type { AssistantLanguage, GroupHit, PendingAction, StudentCard } from './types'

const TEMPLATE_PATH = path.join(process.cwd(), 'data', 'templates', 'blank-certificate.pdf')

export async function listGroups(): Promise<GroupHit[]> {
  return listAssistantGroups()
}

async function requestJson(handler: (request: NextRequest) => Promise<Response>, url: string, body?: unknown) {
  const request = new NextRequest(url, {
    method: 'POST',
    headers: body ? { 'Content-Type': 'application/json' } : undefined,
    body: body ? JSON.stringify(body) : undefined,
  })
  const response = await handler(request)
  const data = await response.json().catch(() => ({}))
  return { ok: response.ok, status: response.status, data }
}

export async function performAction(pending: PendingAction, language: AssistantLanguage): Promise<string> {
  if (pending.action === 'create_certificate') return createCertificate(pending.args, language)
  if (pending.action === 'add_to_group') return addToGroup(pending.args, language)
  return sendWhatsApp(pending.args, language)
}

async function createCertificate(args: Record<string, string>, language: AssistantLanguage): Promise<string> {
  const name = args.studentName
  const type = args.certificateType === 'phase1' ? 'phase1' : 'full'
  const localId = args.source === 'local' ? args.studentId.replace(/^local-/, '') : ''
  const local = localId
    ? await prisma.student.findUnique({ where: { id: localId } })
    : await findBestLocalStudent({ phone: args.phone, name })
  // The certificate endpoint overwrites every profile field it receives. Never
  // send an incomplete payload for an external/contact-only match, and never
  // let a fuzzy identity match replace a different person's record.
  if (!local || !certificateStudentMatches({ name, phone: args.phone }, local)) {
    return language === 'ur'
      ? 'محفوظ طالب علم کی تصدیق نہیں ہو سکی۔ براہ کرم سرٹیفکیٹ صفحہ استعمال کریں۔'
      : 'I could not safely match this student’s saved record. Please use the Certificates page to review their details.'
  }
  const numbers = await requestJson(nextCertificateNumber, 'http://local/api/certificate/next-number')
  if (!numbers.ok) {
    const reason = typeof numbers.data.error === 'string' ? numbers.data.error : ''
    return language === 'ur'
      ? `سرٹیفکیٹ نمبر نہیں مل سکا۔ ${reason}`.trim()
      : `I could not get a certificate number. ${reason}`.trim()
  }
  const saved = await requestJson(saveStudent, 'http://local/api/students', {
    name: local?.name || name,
    phone: local?.phone || args.phone || '',
    phoneAlt: local?.phoneAlt || '',
    address: local?.address || '',
    apartment: local?.apartment || '',
    municipality: local?.municipality || '',
    province: local?.province || '',
    postalCode: local?.postalCode || '',
    licenceNumber: local?.licenceNumber || '',
    registrationDate: local?.registrationDate || '',
    expiryDate: local?.expiryDate || '',
    module1Date: local?.module1Date || '',
    module2Date: local?.module2Date || '',
    module3Date: local?.module3Date || '',
    module4Date: local?.module4Date || '',
    module5Date: local?.module5Date || '',
    module6Date: local?.module6Date || '',
    module7Date: local?.module7Date || '',
    module8Date: local?.module8Date || '',
    module9Date: local?.module9Date || '',
    module10Date: local?.module10Date || '',
    module11Date: local?.module11Date || '',
    module12Date: local?.module12Date || '',
    sortie1Date: local?.sortie1Date || '',
    sortie2Date: local?.sortie2Date || '',
    sortie3Date: local?.sortie3Date || '',
    sortie4Date: local?.sortie4Date || '',
    sortie5Date: local?.sortie5Date || '',
    sortie6Date: local?.sortie6Date || '',
    sortie7Date: local?.sortie7Date || '',
    sortie8Date: local?.sortie8Date || '',
    sortie9Date: local?.sortie9Date || '',
    sortie10Date: local?.sortie10Date || '',
    sortie11Date: local?.sortie11Date || '',
    sortie12Date: local?.sortie12Date || '',
    sortie13Date: local?.sortie13Date || '',
    sortie14Date: local?.sortie14Date || '',
    sortie15Date: local?.sortie15Date || '',
    certificateType: type,
    contractNumber: String(numbers.data.contractNumber || ''),
    attestationNumber: String(numbers.data.attestationNumber || ''),
    localStudentId: local?.id,
  })
  if (!saved.ok) {
    const reason = typeof saved.data.error === 'string' ? saved.data.error : ''
    return language === 'ur'
      ? `سرٹیفکیٹ نہیں بن سکا۔ ${reason}`.trim()
      : `I could not make the certificate. ${reason}`.trim()
  }
  const certificateId = saved.data.certificate?.id
  const studentId = saved.data.student?.id
  let pdfNote = ''
  try {
    await fs.access(TEMPLATE_PATH)
    if (certificateId && studentId) {
      const pdf = await regenerateCertificate(new NextRequest('http://local/api/certificate/regenerate', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ studentId, certificateId, certificateType: type }),
      }))
      pdfNote = pdf.ok
        ? ''
        : (language === 'ur' ? ' پی ڈی ایف نہیں بن سکی۔' : ' The PDF could not be built.')
    }
  } catch {
    pdfNote = language === 'ur'
      ? ' ریکارڈ محفوظ ہے، مگر پی ڈی ایف کا سانچہ نہیں ملا۔'
      : ' The record is saved, but the PDF template is not uploaded yet.'
  }
  const kind = type === 'phase1'
    ? (language === 'ur' ? 'فیز ون' : 'Phase 1')
    : (language === 'ur' ? 'پورا' : 'full')
  return language === 'ur'
    ? `ہو گیا۔ میں نے ${name} کا ${kind} سرٹیفکیٹ بنا دیا۔${pdfNote}`
    : `Done. I made the ${kind} certificate for ${name}.${pdfNote}`
}

async function addToGroup(args: Record<string, string>, language: AssistantLanguage): Promise<string> {
  const phone = (args.phone || '').replace(/\D/g, '')
  if (phone.length < 10) {
    return language === 'ur'
      ? 'ان کے پاس فون نمبر نہیں ہے، اس لیے میں گروپ میں شامل نہیں کر سکتا۔'
      : 'They have no phone number, so I cannot add them to the group.'
  }
  const group = await prisma.group.findUnique({ where: { id: args.groupId } })
  if (!group) {
    return language === 'ur' ? 'مجھے وہ گروپ نہیں ملا۔' : 'I could not find that group.'
  }
  const jid = `${phone}@c.us`
  await prisma.contact.upsert({
    where: { id: jid },
    update: { phone, name: args.studentName || undefined, lastSynced: new Date() },
    create: { id: jid, phone, name: args.studentName || null },
  })
  await prisma.groupMember.upsert({
    where: { groupId_contactId: { groupId: group.id, contactId: jid } },
    update: { phone },
    create: { groupId: group.id, contactId: jid, phone },
  })
  const state = getWhatsAppState()
  let warning = ''
  let added = false
  if (state.isConnected) {
    const result = await addParticipantToGroup(group.id, phone)
    added = result.success
    if (!result.success) {
      const check = await checkWhatsAppNumber(phone).catch(() => null)
      warning = check && !check.registered
        ? (language === 'ur' ? ' اس نمبر پر واٹس ایپ نہیں ہے۔' : ' That number has no WhatsApp.')
        : (language === 'ur' ? ' واٹس ایپ گروپ میں شامل نہیں ہو سکا۔' : ' WhatsApp could not add them to the group.')
      await recordGroupInvite(group.id, phone, 'unsent')
    }
  } else {
    warning = language === 'ur'
      ? ' واٹس ایپ بند ہے، اس لیے میں نے انہیں اسکول کی فہرست میں محفوظ کیا۔'
      : ' WhatsApp is off, so I saved them in the school list.'
    await recordGroupInvite(group.id, phone, 'unsent')
  }
  if (!added) return language === 'ur'
    ? `${args.studentName} کو اسکول کی فہرست میں محفوظ کیا گیا ہے۔${warning}`
    : `${args.studentName} was saved in the school list for ${group.name}.${warning}`
  return language === 'ur'
    ? `ہو گیا۔ ${args.studentName} اب ${group.name} میں ہیں۔`
    : `Done. ${args.studentName} is in ${group.name}.`
}

async function sendWhatsApp(args: Record<string, string>, language: AssistantLanguage): Promise<string> {
  const phone = (args.phone || '').replace(/\D/g, '')
  const message = args.message?.trim()
  if (!message) return language === 'ur' ? 'پیغام خالی ہے۔' : 'The message is empty.'
  if (phone.length < 10) {
    return language === 'ur' ? 'فون نمبر نہیں ہے، اس لیے پیغام نہیں گیا۔' : 'There is no phone number, so the message was not sent.'
  }
  const state = getWhatsAppState()
  if (!state.isConnected) {
    return language === 'ur'
      ? 'واٹس ایپ بند ہے، اس لیے پیغام نہیں گیا۔'
      : 'WhatsApp is off, so the message was not sent.'
  }
  if (args.groupId) await sendMessageToGroup(args.groupId, message)
  else await sendPrivateMessage(phone, message)
  return language === 'ur'
    ? `بھیج دیا۔ ${args.studentName} کو واٹس ایپ چلا گیا۔`
    : `Sent. ${args.studentName} got the WhatsApp.`
}

export async function describeLeads(language: AssistantLanguage): Promise<string> {
  const count = await prisma.lead.count({ where: { status: 'new', isTest: false } })
  if (count === 0) {
    return language === 'ur' ? 'ابھی کوئی نیا لیڈ نہیں۔' : 'There are no new leads right now.'
  }
  return language === 'ur'
    ? `${count} نئے لیڈ ہیں۔ لیڈز کے صفحے پر کھولیں۔`
    : `${count} new ${count === 1 ? 'lead' : 'leads'}. They are on the Leads page.`
}

export async function describeGroupList(language: AssistantLanguage): Promise<string> {
  const groups = await listAssistantGroups()
  if (groups.length === 0) {
    return language === 'ur' ? 'ابھی کوئی گروپ محفوظ نہیں۔' : 'There are no groups saved yet.'
  }
  const names = groups.slice(0, 3).map(group => group.name).join(', ')
  return language === 'ur'
    ? `${groups.length} گروپ ہیں۔ شروع کے نام: ${names}۔`
    : `There are ${groups.length} groups. The first ones are ${names}.`
}

export async function describeInvoices(student: StudentCard, language: AssistantLanguage): Promise<string> {
  const phone = (student.phone || '').replace(/\D/g, '')
  const invoices = await prisma.invoice.findMany({
    where: {
      ...activeInvoiceWhere,
      OR: [
        { studentName: { contains: student.name } },
        ...(phone.length >= 7 ? [{ studentPhone: { contains: phone.slice(-10) } }] : []),
      ],
    },
    orderBy: { createdAt: 'desc' },
    take: 3,
    select: { invoiceNumber: true, total: true, paymentStatus: true },
  })
  if (invoices.length === 0) {
    return language === 'ur'
      ? `یہ ${student.name} ہیں۔ مجھے ان کی کوئی انوائس نہیں ملی۔`
      : `This is ${student.name}. I don't see an invoice for them.`
  }
  const latest = invoices[0]
  return language === 'ur'
    ? `یہ ${student.name} ہیں۔ تازہ انوائس ${latest.invoiceNumber} ہے، ${latest.paymentStatus}۔`
    : `This is ${student.name}. The latest invoice is ${latest.invoiceNumber}, ${latest.paymentStatus}.`
}

export async function describeClasses(student: StudentCard, language: AssistantLanguage): Promise<string> {
  try {
    const events = await loadStudentCalendarHistory({
      studentName: student.name,
      phone: student.phone || '',
    })
    const upcoming = events
      .filter(event => event.start_dt.slice(0, 10) >= new Date().toISOString().slice(0, 10))
      .slice(0, 1)
    if (upcoming.length === 0) {
      return language === 'ur'
        ? `یہ ${student.name} ہیں۔ آگے کوئی کلاس نہیں ملی۔`
        : `This is ${student.name}. I don't see an upcoming class.`
    }
    const when = upcoming[0].start_dt.slice(0, 16).replace('T', ' ')
    return language === 'ur'
      ? `یہ ${student.name} ہیں۔ اگلی کلاس ${when} ہے۔`
      : `This is ${student.name}. The next class is ${when}.`
  } catch {
    return language === 'ur'
      ? `یہ ${student.name} ہیں۔ کیلنڈر ابھی نہیں کھل سکا۔`
      : `This is ${student.name}. I could not open the calendar.`
  }
}
