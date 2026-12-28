import { degrees, PDFDocument } from 'pdf-lib'
import sharp from 'sharp'

export const LETTER_SIZE: [number, number] = [612, 792]
const PRINT_MARGIN = 18 // A quarter inch for ordinary non-borderless printers.
const MAX_PRINT_PAGES = 500

export interface PrintableExamSource {
  bytes: Uint8Array
  mimetype: string
}

type ExamPage = { mimetype: string; createdAt: Date; pageNumber: number }

/** A later photo replaces an earlier attempt for printing only. Keep PDF-only submissions printable. */
export function selectExamPrintPages<T extends {
  contactId: string | null
  studentKey: string
  extractedAnswers: string | null
  pages: ExamPage[]
}>(submissions: T[]) {
  const selected = new Map<string, { page: T['pages'][number]; extractedAnswers: string | null }>()
  for (const submission of submissions) {
    const key = submission.contactId ? `contact:${submission.contactId}` : `student:${submission.studentKey}`
    for (const page of submission.pages) {
      const previous = selected.get(key)?.page
      if (previous) {
        const photo = page.mimetype.startsWith('image/')
        const wasPhoto = previous.mimetype.startsWith('image/')
        const newer = page.createdAt.getTime() - previous.createdAt.getTime() || page.pageNumber - previous.pageNumber
        if (photo === wasPhoto ? newer <= 0 : !photo) continue
      }
      selected.set(key, { page, extractedAnswers: submission.extractedAnswers })
    }
  }
  return [...selected.values()]
}

/** Fit every original page to one letter sheet without cropping or distortion. */
export async function createLetterExamPdf(sources: PrintableExamSource[]): Promise<Uint8Array> {
  const output = await PDFDocument.create()
  const availableWidth = LETTER_SIZE[0] - PRINT_MARGIN * 2
  const availableHeight = LETTER_SIZE[1] - PRINT_MARGIN * 2

  for (const source of sources) {
    if (source.mimetype.startsWith('image/')) {
      const jpg = await sharp(Buffer.from(source.bytes), { failOn: 'error' })
        .rotate()
        .flatten({ background: '#ffffff' })
        .jpeg({ quality: 92, chromaSubsampling: '4:4:4' })
        .toBuffer()
      const image = await output.embedJpg(jpg)
      const scale = Math.min(availableWidth / image.width, availableHeight / image.height)
      const width = image.width * scale
      const height = image.height * scale
      const page = output.addPage(LETTER_SIZE)
      page.drawImage(image, { x: (LETTER_SIZE[0] - width) / 2, y: (LETTER_SIZE[1] - height) / 2, width, height })
    } else if (source.mimetype === 'application/pdf') {
      const original = await PDFDocument.load(source.bytes, { updateMetadata: false })
      for (const originalPage of original.getPages()) {
        const angle = ((originalPage.getRotation().angle % 360) + 360) % 360
        if (![0, 90, 180, 270].includes(angle)) throw new Error('Unsupported PDF page rotation')
        // PDF /Rotate is clockwise; pdf-lib's drawing rotation is counterclockwise.
        const drawAngle = (360 - angle) % 360
        const embedded = await output.embedPage(originalPage)
        const rotatedWidth = angle === 90 || angle === 270 ? embedded.height : embedded.width
        const rotatedHeight = angle === 90 || angle === 270 ? embedded.width : embedded.height
        if (!rotatedWidth || !rotatedHeight) throw new Error('Invalid PDF page dimensions')
        const scale = Math.min(availableWidth / rotatedWidth, availableHeight / rotatedHeight)
        const width = rotatedWidth * scale
        const height = rotatedHeight * scale
        const left = (LETTER_SIZE[0] - width) / 2
        const bottom = (LETTER_SIZE[1] - height) / 2
        const page = output.addPage(LETTER_SIZE)
        page.drawPage(embedded, {
          x: left + (drawAngle === 90 || drawAngle === 180 ? width : 0),
          y: bottom + (drawAngle === 180 || drawAngle === 270 ? height : 0),
          xScale: scale,
          yScale: scale,
          rotate: degrees(drawAngle),
        })
        if (output.getPageCount() > MAX_PRINT_PAGES) throw new Error('Too many exam pages to print at once')
      }
    } else {
      throw new Error(`Unsupported exam attachment type: ${source.mimetype}`)
    }
    if (output.getPageCount() > MAX_PRINT_PAGES) throw new Error('Too many exam pages to print at once')
  }

  if (output.getPageCount() === 0) throw new Error('There are no exam pages to print')
  return output.save()
}
