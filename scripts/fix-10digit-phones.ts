/**
 * Read-only unless --apply is passed.
 *
 * Lists pending ScheduledMessage rows whose memberPhones contain a 10-digit
 * number, and the 11-digit form each one would become. Does not send or
 * resend any WhatsApp message.
 *
 *   npx tsx scripts/fix-10digit-phones.ts
 *   npx tsx scripts/fix-10digit-phones.ts --apply
 *
 * Run --apply only after Ars approves it and after a database backup.
 */
import { PrismaClient } from '@prisma/client'
import { planTenDigitPhoneFix } from '../src/lib/phone-normalize'

const apply = process.argv.includes('--apply')
const prisma = new PrismaClient()

async function main() {
  const rows = await prisma.scheduledMessage.findMany({
    where: { status: 'pending' },
    select: { id: true, groupId: true, memberPhones: true, scheduledAt: true },
    orderBy: { scheduledAt: 'asc' },
  })

  let listed = 0
  let updated = 0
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
    const changes = planTenDigitPhoneFix(phones)
    if (changes.length === 0) continue
    listed += 1
    console.log(`${row.id}  ${row.groupId}  ${row.scheduledAt.toISOString()}`)
    for (const change of changes) console.log(`  ${change.from} -> ${change.to}`)
    if (!apply) continue
    const next = phones.slice()
    for (const change of changes) next[change.index] = change.to
    await prisma.scheduledMessage.update({
      where: { id: row.id },
      data: { memberPhones: JSON.stringify(next) },
    })
    updated += 1
  }

  if (apply) {
    console.log(`Updated ${updated} pending reminder(s). No messages were sent.`)
  } else {
    console.log(`Dry run: ${listed} pending reminder(s) have a 10-digit number.`)
    console.log('No rows were changed and no messages were sent. Re-run with --apply only after a backup.')
  }
}

main()
  .catch(error => {
    console.error(error)
    process.exitCode = 1
  })
  .finally(() => prisma.$disconnect())
