import fs from 'fs'
import path from 'path'
import PDFDocument from 'pdfkit'
import sharp from 'sharp'
import { BRAND, logoHeightForWidth } from './brand'

export const LOGO_FILE = path.join(process.cwd(), 'public', 'qazi-logo.png')
export const EMAIL_LOGO_CONTENT_ID = 'qazi-logo'

export function readLogoBytes(): Buffer {
  return fs.readFileSync(LOGO_FILE)
}

// The widest letterhead is 150 pt. Keep one small, opaque JPEG in memory
// instead of making the printer composite a full-resolution PNG and alpha mask.
// Email attachments and the website still use the original wordmark.
let printLogo: Promise<Buffer> | undefined
export function printLogoBytes() {
  printLogo ??= sharp(LOGO_FILE)
    .resize({ width: 360, withoutEnlargement: true })
    .flatten({ background: BRAND.surface })
    .jpeg({ quality: 85 })
    .toBuffer()
    .catch(error => {
      printLogo = undefined
      throw error
    })
  return printLogo
}

export async function logoDataUrl(): Promise<string | null> {
  try {
    return `data:image/jpeg;base64,${(await printLogoBytes()).toString('base64')}`
  } catch {
    return null
  }
}

export function emailLogoAttachment() {
  return {
    filename: 'qazi-logo.png',
    content: readLogoBytes().toString('base64'),
    content_id: EMAIL_LOGO_CONTENT_ID,
  }
}

type PdfDoc = InstanceType<typeof PDFDocument>

function drawStripe(doc: PdfDoc, height = 6) {
  const width = doc.page.width
  const third = width / 3
  doc.save()
  doc.rect(0, 0, third, height).fill(BRAND.blue)
  doc.rect(third, 0, third, height).fill(BRAND.red)
  doc.rect(third * 2, 0, width - third * 2, height).fill(BRAND.green)
  doc.restore()
}

/** First-page wordmark. Leaves the cursor under the logo and the fill colour on ink. */
export async function drawPdfKitLetterhead(doc: PdfDoc, logoWidth = 150) {
  doc.on('pageAdded', () => drawStripe(doc))
  drawStripe(doc)
  const logoHeight = logoHeightForWidth(logoWidth)
  const x = (doc.page.width - logoWidth) / 2
  const y = 16
  const logo = await printLogoBytes().catch(() => null)
  if (logo) {
    doc.image(logo, x, y, { width: logoWidth })
    doc.y = y + logoHeight + 10
  } else {
    doc.y = 36
  }
  doc.fillColor(BRAND.ink)
}
