import { promises as fs } from 'fs'
import path from 'path'
import { NextRequest, NextResponse } from 'next/server'
import { prisma } from '@/lib/db'
import { PAPER_EXAM_DIR } from '@/lib/paper-exam'
import { buildMarkedPaperExamPage } from '@/lib/paper-exam-marking'
import { createLetterExamPdf, selectExamPrintPages, type PrintableExamSource } from '@/lib/paper-exam-print'
import { paperExamResultIsVerified } from '@/lib/paper-exam-result'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

export async function GET(request: NextRequest, { params }: { params: Promise<{ groupId: string }> }) {
  try {
    const groupId = decodeURIComponent((await params).groupId)
    const sessionId = request.nextUrl.searchParams.get('sessionId')
    if (!sessionId) return NextResponse.json({ error: 'sessionId is required' }, { status: 400 })

    const session = await prisma.paperExamSession.findFirst({
      where: { id: sessionId, groupId },
      include: { submissions: { orderBy: { studentName: 'asc' }, include: { pages: { orderBy: { pageNumber: 'asc' } } } } },
    })
    if (!session) return NextResponse.json({ error: 'Exam session not found' }, { status: 404 })

    const root = path.resolve(PAPER_EXAM_DIR)
    const sources: PrintableExamSource[] = []
    let totalBytes = 0
    for (const { page, extractedAnswers } of selectExamPrintPages(session.submissions)) {
      const filePath = path.resolve(page.filePath)
      if (!filePath.startsWith(`${root}${path.sep}`)) throw new Error('Invalid exam page path')
      // Never print an unverified AI grade as an official result.
      const marked = page.mimetype.startsWith('image/') && paperExamResultIsVerified(extractedAnswers)
        ? await buildMarkedPaperExamPage(page.id, { requireVerified: true, forPrint: true })
        : null
      const bytes = marked ? marked.bytes : await fs.readFile(filePath)
      totalBytes += bytes.length
      if (totalBytes > 200 * 1024 * 1024) throw new Error('Exam files are too large to print together')
      sources.push({ bytes, mimetype: marked ? marked.contentType : page.mimetype, printReadyJpeg: Boolean(marked) })
    }
    if (!sources.length) return NextResponse.json({ error: 'There are no exam pages to print' }, { status: 404 })

    const bytes = await createLetterExamPdf(sources)
    return new NextResponse(new Uint8Array(bytes), { headers: {
      'Cache-Control': 'private, no-store',
      'Content-Type': 'application/pdf',
      'Content-Disposition': 'inline; filename="paper-exams-letter.pdf"',
      'Content-Length': String(bytes.length),
      'X-Content-Type-Options': 'nosniff',
    } })
  } catch (error) {
    console.error('[PaperExam print all] Failed:', error instanceof Error ? error.message : 'Unknown error')
    return NextResponse.json({ error: error instanceof Error ? error.message : 'Could not prepare the exams for printing' }, { status: 500 })
  }
}
