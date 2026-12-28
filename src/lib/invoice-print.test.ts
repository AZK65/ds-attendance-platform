import assert from 'node:assert/strict'
import test from 'node:test'
import { PDFDocument, PDFName, PDFRawStream } from 'pdf-lib'
import sharp from 'sharp'
import { invoicePrintCopies } from './invoice-print'
import { printLogoBytes } from './brand-assets'
import { pdfSignatureBytes, pdfSignatureUrl } from './pdf-signature'

test('Print 3x collates multi-page invoices and embeds the logo only once', async () => {
  const source = await PDFDocument.create()
  const logo = await source.embedJpg(await printLogoBytes())
  const front = source.addPage([612, 792])
  front.drawImage(logo, { x: 30, y: 650, width: 118, height: 46 })
  source.addPage([612, 700]).drawText('Payment history')
  const original = await source.save()
  const copies = await invoicePrintCopies(original)
  const doc = await PDFDocument.load(copies)
  const pages = doc.getPages()
  assert.deepEqual(pages.map(page => page.getHeight()), [792, 700, 792, 700, 792, 700])
  assert.equal(new Set(pages.map(page => page.ref.toString())).size, 6)
  const images = doc.context.enumerateIndirectObjects().filter(([, obj]) =>
    obj instanceof PDFRawStream && obj.dict.get(PDFName.of('Subtype')) === PDFName.of('Image'))
  assert.equal(images.length, 1)
  assert.ok(copies.byteLength < original.byteLength * 1.25)
})

test('print signatures keep transparent ink, aspect ratio and original uploads', async () => {
  const src = await sharp(Buffer.from('<svg width="1600" height="400" xmlns="http://www.w3.org/2000/svg"><path stroke="black" stroke-width="12" d="M10 90L500 50L300 230"/></svg>')).png().toBuffer()
  const original = Buffer.from(src)
  const output = await pdfSignatureBytes(src)
  assert.ok(src.equals(original))
  const info = await sharp(output).metadata()
  assert.deepEqual([info.width, info.height, info.hasAlpha], [800, 200, true])
  const alpha = (await sharp(output).stats()).channels[3]
  assert.equal(alpha.min, 0)
  assert.equal(alpha.max, 255)
  assert.equal(await pdfSignatureBytes(output), output)
  assert.equal(await pdfSignatureUrl('data:image/png;base64,bad'), 'data:image/png;base64,bad')
})
