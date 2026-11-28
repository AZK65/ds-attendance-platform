import { mkdir, writeFile } from 'node:fs/promises'
import { NextRequest } from 'next/server'
import { POST } from '../src/app/api/scheduling/truck-schedule-pdf/route'

async function main() {
  const classes = [
    ['2026-11-08', 1, 2, '14:00', '18:00'],
    ['2026-11-09', 3, 4, '14:00', '18:00'],
    ['2026-11-11', 5, 6, '14:00', '18:00'],
    ['2026-11-17', 7, 7, '16:00', '18:00'],
    ['2026-11-22', 10, 11, '14:00', '18:00'],
  ].map(([date, classNumber, classNumberEnd, startTime, endTime]) => ({ date, classNumber, classNumberEnd, startTime, endTime, isExam: false }))
  const response = await POST(new NextRequest('http://localhost/api/scheduling/truck-schedule-pdf', { method: 'POST', body: JSON.stringify({ studentName: 'Sample student', studentPhone: '', classes }) }))
  if (!response.ok) throw new Error(await response.text())
  await mkdir('tmp/pdfs', { recursive: true })
  await writeFile('tmp/pdfs/truck-numbering.pdf', Buffer.from(await response.arrayBuffer()))
  console.log('tmp/pdfs/truck-numbering.pdf')
}
main().catch(error => { console.error(error); process.exitCode = 1 })
