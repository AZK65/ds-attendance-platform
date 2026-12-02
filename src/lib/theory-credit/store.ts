import { randomBytes } from 'crypto'
import { mkdir, open, readFile, rm, stat } from 'fs/promises'
import path from 'path'
import { PDFDocument } from 'pdf-lib'
import { prisma } from '@/lib/db'
import { SaaqError } from '@/lib/saaq-attestations/errors'
import {
  cleanOriginalName,
  sha256Hex,
  storedRelativePath,
  type SniffedType,
} from '@/lib/saaq-attestations/sniff'
import { assertUploadBytes } from '@/lib/saaq-attestations/validate'
import type { TheoryCreditSummary } from './display'
import { TheoryCreditError } from './errors'
import { parseReplaceReason, parseTheoryCreditFields, type TheoryCreditFields } from './validate'

const STORED_PATH = /^c[a-z0-9]{24}\/c[a-z0-9]{24}\.(pdf|jpg|png|webp|heic)$/

let rootOverride: string | null = null

export function theoryCreditsRoot(): string {
  if (rootOverride) return path.resolve(rootOverride)
  return path.join(process.cwd(), 'data', 'theory-credits')
}

/** Tests point storage at a temp directory. Production leaves this unset. */
export function setTheoryCreditsRoot(dir: string | null) {
  rootOverride = dir
}

function newId(): string {
  return `c${randomBytes(16).toString('hex').slice(0, 24)}`
}

function absoluteFromStored(storedPath: string): string {
  if (!STORED_PATH.test(storedPath)) {
    throw new TheoryCreditError(400, 'invalid_path', 'Stored path is invalid')
  }
  const root = path.resolve(theoryCreditsRoot())
  const [creditId, filename] = storedPath.split('/')
  const absolute = path.resolve(root, creditId, filename)
  if (!absolute.startsWith(root + path.sep)) {
    throw new TheoryCreditError(400, 'invalid_path', 'Stored path is invalid')
  }
  return absolute
}

async function writeExclusive(relative: string, bytes: Buffer) {
  const absolute = absoluteFromStored(relative)
  await mkdir(path.dirname(absolute), { recursive: true })
  const handle = await open(absolute, 'wx')
  try {
    await handle.writeFile(bytes)
    await handle.sync()
  } catch (error) {
    await handle.close()
    await rm(absolute, { force: true })
    throw error
  }
  await handle.close()
  return absolute
}

async function fileOnDisk(storedPath: string | null, sizeBytes: number): Promise<boolean> {
  if (!storedPath) return false
  try {
    const info = await stat(absoluteFromStored(storedPath))
    return info.isFile() && info.size === sizeBytes
  } catch {
    return false
  }
}

async function assertPdfLoads(bytes: Buffer) {
  try {
    const doc = await PDFDocument.load(bytes, { ignoreEncryption: true, updateMetadata: false })
    if (doc.getPageCount() < 1) throw new Error('no pages')
  } catch (error) {
    if (error instanceof TheoryCreditError) throw error
    throw new TheoryCreditError(400, 'invalid_pdf', 'This PDF could not be opened')
  }
}

type CreditRow = {
  id: string
  externalStudentId: number
  previousSchoolName: string
  previousSchoolNumber: string | null
  theoryCompletedOn: string
  note: string | null
  createdBy: string | null
  createdAt: Date
  updatedAt: Date
  currentFileId: string | null
  files: Array<{
    id: string
    storedPath: string | null
    originalName: string
    mimeType: string
    sizeBytes: number
    uploadedAt: Date
    deletedAt: Date | null
  }>
}

async function present(row: CreditRow): Promise<TheoryCreditSummary & { externalStudentId: number }> {
  const current = row.currentFileId
    ? row.files.find(file => file.id === row.currentFileId && !file.deletedAt) || null
    : null
  const available = current ? await fileOnDisk(current.storedPath, current.sizeBytes) : false
  return {
    externalStudentId: row.externalStudentId,
    previousSchoolName: row.previousSchoolName,
    previousSchoolNumber: row.previousSchoolNumber,
    theoryCompletedOn: row.theoryCompletedOn,
    note: row.note,
    createdBy: row.createdBy,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
    proof: current ? {
      id: current.id,
      originalName: current.originalName,
      mimeType: current.mimeType,
      sizeBytes: current.sizeBytes,
      uploadedAt: current.uploadedAt.toISOString(),
      available,
    } : null,
  }
}

const includeFiles = { files: true } as const

export async function getTheoryCredit(externalStudentId: number) {
  const row = await prisma.studentTheoryCredit.findUnique({
    where: { externalStudentId },
    include: includeFiles,
  })
  if (!row) return null
  return present(row)
}

export async function listTheoryCredits() {
  const rows = await prisma.studentTheoryCredit.findMany({
    orderBy: { createdAt: 'desc' },
    select: {
      externalStudentId: true,
      previousSchoolName: true,
      theoryCompletedOn: true,
    },
  })
  return rows
}

export async function saveTheoryCredit(input: {
  externalStudentId: number
  fields: TheoryCreditFields
  actorLabel: string | null
}) {
  const existing = await prisma.studentTheoryCredit.findUnique({
    where: { externalStudentId: input.externalStudentId },
  })
  if (existing) {
    await prisma.studentTheoryCredit.update({
      where: { id: existing.id },
      data: {
        ...input.fields,
        updatedBy: input.actorLabel,
      },
    })
  } else {
    await prisma.studentTheoryCredit.create({
      data: {
        id: newId(),
        externalStudentId: input.externalStudentId,
        ...input.fields,
        createdBy: input.actorLabel,
        updatedBy: input.actorLabel,
      },
    })
  }
  const saved = await getTheoryCredit(input.externalStudentId)
  if (!saved) throw new TheoryCreditError(500, 'save_failed', 'Could not save the theory mark')
  return saved
}

export async function uploadTheoryCreditProof(input: {
  externalStudentId: number
  bytes: Buffer
  originalName: string
  reason?: string | null
  actorSessionId: string | null
}) {
  let sniffed: SniffedType
  try {
    sniffed = assertUploadBytes(input.bytes)
  } catch (error) {
    if (error instanceof SaaqError) {
      throw new TheoryCreditError(error.status, error.code, error.message)
    }
    throw error
  }
  if (sniffed.extension === 'pdf') await assertPdfLoads(input.bytes)

  const credit = await prisma.studentTheoryCredit.findUnique({
    where: { externalStudentId: input.externalStudentId },
    include: includeFiles,
  })
  if (!credit) throw new TheoryCreditError(404, 'not_found', 'Save the school and date before uploading a file')

  const previous = credit.currentFileId
    ? credit.files.find(file => file.id === credit.currentFileId && !file.deletedAt && file.storedPath) || null
    : null
  const replacing = Boolean(previous)
  const reason = parseReplaceReason(input.reason, replacing)
  const fileId = newId()
  const relative = storedRelativePath(credit.id, fileId, sniffed.extension)
  await writeExclusive(relative, input.bytes)
  try {
    await prisma.$transaction(async (tx) => {
      const latest = await tx.studentTheoryCreditFile.findFirst({
        where: { creditId: credit.id },
        orderBy: { version: 'desc' },
        select: { version: true },
      })
      await tx.studentTheoryCreditFile.create({
        data: {
          id: fileId,
          creditId: credit.id,
          version: (latest?.version || 0) + 1,
          storedPath: relative,
          originalName: cleanOriginalName(input.originalName),
          mimeType: sniffed.mimeType,
          sizeBytes: input.bytes.length,
          sha256: sha256Hex(input.bytes),
          uploadedBySession: input.actorSessionId,
        },
      })
      if (previous) {
        await tx.studentTheoryCreditFile.update({
          where: { id: previous.id },
          data: { replacedAt: new Date(), replaceReason: reason },
        })
      }
      await tx.studentTheoryCredit.update({
        where: { id: credit.id },
        data: { currentFileId: fileId },
      })
    })
  } catch (error) {
    await rm(absoluteFromStored(relative), { force: true })
    throw error
  }
  const saved = await getTheoryCredit(input.externalStudentId)
  if (!saved) throw new TheoryCreditError(500, 'save_failed', 'Could not save the file')
  return saved
}

export async function readTheoryCreditFile(externalStudentId: number, fileId: string) {
  const credit = await prisma.studentTheoryCredit.findUnique({
    where: { externalStudentId },
    include: includeFiles,
  })
  const file = credit?.files.find(item => item.id === fileId && item.storedPath && !item.deletedAt) || null
  if (!file?.storedPath) throw new TheoryCreditError(404, 'not_found', 'File not found')
  if (!(await fileOnDisk(file.storedPath, file.sizeBytes))) {
    throw new TheoryCreditError(404, 'not_found', 'File not found')
  }
  const bytes = await readFile(absoluteFromStored(file.storedPath))
  return { bytes, mimeType: file.mimeType, originalName: file.originalName }
}

/**
 * Removes the mark and its proof files. Does not touch grades, signatures,
 * attendance, attestations, or contracts.
 */
export async function removeTheoryCredit(externalStudentId: number) {
  const credit = await prisma.studentTheoryCredit.findUnique({
    where: { externalStudentId },
    include: includeFiles,
  })
  if (!credit) return
  const paths = credit.files.map(file => file.storedPath).filter((item): item is string => !!item)
  await prisma.studentTheoryCreditFile.deleteMany({ where: { creditId: credit.id } })
  await prisma.studentTheoryCredit.delete({ where: { id: credit.id } })
  for (const stored of paths) {
    try {
      await rm(absoluteFromStored(stored), { force: true })
    } catch {
      // The row is already gone. A leftover file is not a signature.
    }
  }
}

export { parseTheoryCreditFields }
