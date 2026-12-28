import test from 'node:test'
import assert from 'node:assert/strict'
import sharp from 'sharp'
import { degrees, PDFDocument, rgb, StandardFonts } from 'pdf-lib'
import { createLetterExamPdf, LETTER_SIZE } from './paper-exam-print'

test('fits photos and every PDF page onto individual letter sheets', async () => {
  const portrait = await sharp({ create: { width: 800, height: 1200, channels: 3, background: '#f87171' } }).jpeg().toBuffer()
  const landscape = await sharp({ create: { width: 1400, height: 700, channels: 3, background: '#60a5fa' } }).png().toBuffer()
  const input = await PDFDocument.create()
  const font = await input.embedFont(StandardFonts.Helvetica)
  input.addPage([400, 600]).drawText('FIRST PAGE', { x: 25, y: 500, font, color: rgb(0, 0, 0) })
  const rotated = input.addPage([600, 400])
  rotated.setRotation(degrees(90))
  rotated.drawText('ROTATED PAGE', { x: 25, y: 300, font, color: rgb(0, 0, 0) })

  const bytes = await createLetterExamPdf([
    { bytes: portrait, mimetype: 'image/jpeg' },
    { bytes: landscape, mimetype: 'image/png' },
    { bytes: await input.save(), mimetype: 'application/pdf' },
  ])
  const result = await PDFDocument.load(bytes)
  assert.equal(result.getPageCount(), 4)
  for (const page of result.getPages()) assert.deepEqual([page.getWidth(), page.getHeight()], LETTER_SIZE)
})

test('does not silently omit empty, corrupt or unsupported files', async () => {
  await assert.rejects(createLetterExamPdf([]), /no exam pages/i)
  await assert.rejects(createLetterExamPdf([{ bytes: Buffer.from('bad'), mimetype: 'image/jpeg' }]))
  await assert.rejects(createLetterExamPdf([{ bytes: Buffer.from('bad'), mimetype: 'text/plain' }]), /unsupported/i)
})
