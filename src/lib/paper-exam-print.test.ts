import test from 'node:test'
import assert from 'node:assert/strict'
import sharp from 'sharp'
import { degrees, PDFDocument, PDFRawStream, rgb, StandardFonts } from 'pdf-lib'
import { createLetterExamPdf, LETTER_SIZE, selectExamPrintPages } from './paper-exam-print'

test('print all selects the latest photo per student and keeps its own grade', () => {
  const first = { mimetype: 'image/jpeg', pageNumber: 1, createdAt: new Date(1) }
  const second = { ...first, pageNumber: 2 }
  const latest = { ...first, createdAt: new Date(2) }
  const pdf = { ...first, mimetype: 'application/pdf', createdAt: new Date(3) }
  const base = { contactId: null, studentKey: 'a', extractedAnswers: null, pages: [second, first] }
  const result = selectExamPrintPages([
    base,
    { ...base, studentKey: 'b', contactId: 'same' },
    { ...base, studentKey: 'c', contactId: 'same', pages: [latest, pdf], extractedAnswers: 'latest-grade' },
    { ...base, studentKey: 'd', pages: [pdf] },
    { ...base, studentKey: 'empty', pages: [] },
  ])
  assert.deepEqual(result, [
    { page: second, extractedAnswers: null },
    { page: latest, extractedAnswers: 'latest-grade' },
    { page: pdf, extractedAnswers: null },
  ])
  assert.equal(base.pages.length, 2)
})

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

test('shrinks camera photos and preserves a prepared JPEG without a second lossy encode', async () => {
  const photo = await sharp({ create: { width: 2400, height: 3000, channels: 3, background: '#ccc' } }).jpeg().toBuffer()
  const marked = await sharp(photo).resize(700).jpeg({ quality: 83 }).toBuffer()
  const pdf = await PDFDocument.load(await createLetterExamPdf([
    { bytes: photo, mimetype: 'image/jpeg' },
    { bytes: marked, mimetype: 'image/jpeg', printReadyJpeg: true },
  ]))
  const jpgs = pdf.context.enumerateIndirectObjects().flatMap(([, stream]) =>
    stream instanceof PDFRawStream && stream.getContents()[0] === 0xff ? [Buffer.from(stream.getContents())] : [])
  assert.equal(jpgs.length, 2)
  const resized = await sharp(jpgs[0]).metadata()
  assert.deepEqual([resized.width, resized.height], [1080, 1350])
  assert.ok(jpgs[1].equals(marked))
})

test('does not silently omit empty, corrupt or unsupported files', async () => {
  await assert.rejects(createLetterExamPdf([]), /no exam pages/i)
  await assert.rejects(createLetterExamPdf([{ bytes: Buffer.from('bad'), mimetype: 'image/jpeg' }]))
  await assert.rejects(createLetterExamPdf([{ bytes: Buffer.from('bad'), mimetype: 'text/plain' }]), /unsupported/i)
})
