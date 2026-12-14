/**
 * Read-only unless --apply is passed.
 *
 * For each pending ScheduledMessage whose memberPhones holds a 10-digit
 * number, looks for a saved student phone whose digits end with those 10.
 * The listed replacement is that saved number, with formatting removed.
 * A number with no match, or more than one different match, is flagged.
 * A leading 1 is never guessed. No WhatsApp message is sent.
 *
 *   npx tsx scripts/fix-10digit-phones.ts
 *   npx tsx scripts/fix-10digit-phones.ts --apply
 *
 * Run --apply only after a database backup and after Ars approves it.
 */
import { PrismaClient } from '@prisma/client'
import { matchTruncatedPhone } from '../src/lib/phone-normalize'

const apply = process.argv.includes('--apply')
const prisma = new PrismaClient()

async function savedPhones(): Promise<string[]> {
  const [students, registrations, contacts, members] = await Promise.all([
    prisma.student.findMany({ select: { phone: true } }),
    prisma.studentRegistration.findMany({ select: { phoneNumber: true } }),
    prisma.contact.findMany({ select: { phone: true } }),
    prisma.groupMember.findMany({ select: { phone: true } }),
  ])
  return [
    ...students.map(row => row.phone || ''),
    ...registrations.map(row => row.phoneNumber || ''),
    ...contacts.map(row => row.phone || ''),
    ...members.map(row => row.phone || ''),
  ].filter(Boolean)
}

async function main() {
  const saved = await savedPhones()
  const rows = await prisma.scheduledMessage.findMany({
    where: { status: 'pending' },
    select: { id: true, groupId: true, memberPhones: true, scheduledAt: true },
    orderBy: { scheduledAt: 'asc' },
  })

  let listed = 0
  let updated = 0
  let flagged = 0
  for (const row of rows) {
    let phones: string[]
    try {
      const parsed = JSON.parse(row.memberPhones)
      if (!Array.isArray(parsed)) continue
      phones = parsed.map(value => String(value))
    } catch {
      console.log(`SKIP ${row.id}  memberPhones is not valid JSON`)
      continue
    }
    if (!phones.some(phone => phone.replace(/\D/g, '').length === 10)) continue
    listed += 1
    console.log(`${row.id}  ${row.groupId}  ${row.scheduledAt.toISOString()}`)
    const next = phones.slice()
    let canWrite = false
    phones.forEach((phone, index) => {
      if (phone.replace(/\D/g, '').length !== 10) return
      const match = matchTruncatedPhone(phone, saved)
      if (match.kind === 'replace') {
        console.log(`  ${match.from} -> ${match.to}`)
        next[index] = match.to
        canWrite = true
      } else if (match.kind === 'same') {
        console.log(`  ${match.from}  saved number is already these 10 digits`)
      } else if (match.kind === 'ambiguous') {
        flagged += 1
        console.log(`  FLAG ${match.from}  more than one saved number: ${match.options.join(', ')}`)
      } else {
        flagged += 1
        console.log(`  FLAG ${match.from}  no saved student phone ends with these digits`)
      }
    })
    if (!apply || !canWrite) continue
    await prisma.scheduledMessage.update({
      where: { id: row.id },
      data: { memberPhones: JSON.stringify(next) },
    })
    updated += 1
  }

  if (apply) {
    console.log(`Updated ${updated} pending reminder(s). Flagged ${flagged} number(s) were left unchanged. No messages were sent.`)
  } else {
    console.log(`Dry run: ${listed} pending reminder(s) have a 10-digit number. Flagged ${flagged}.`)
    console.log('No rows were changed and no messages were sent. Re-run with --apply only after a backup.')
  }
}

main()
  .catch(error => {
    console.error(error)
    process.exitCode = 1
  })
  .finally(() => prisma.$disconnect())
