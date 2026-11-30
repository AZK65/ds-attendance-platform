// Files the agent produces for staff — an invoice PDF, an attendance sheet.
//
// Many of the platform's generators answer a POST with the file itself, so
// there is no address to send anyone to. The agent keeps the bytes here and
// hands back a link that the staff member's own signed-in browser can open.
//
// Stored next to the database, on the same persistent volume, so a link in a
// chat from yesterday still opens. Old files are swept as new ones arrive.

import { randomBytes } from 'crypto'
import { mkdir, readdir, readFile, stat, unlink, writeFile } from 'fs/promises'
import { tmpdir } from 'os'
import path from 'path'

export const MAX_FILE_BYTES = 20 * 1024 * 1024
const KEEP_MS = 30 * 24 * 60 * 60 * 1000

export type AgentFile = { id: string; name: string; contentType: string; sizeBytes: number; url: string }

type Meta = { name: string; contentType: string; sizeBytes: number; createdAt: number }

const ID = /^[a-f0-9]{32}$/

function directory(): string {
  const database = process.env.DATABASE_URL || ''
  const base = database.startsWith('file:') ? path.dirname(path.resolve(database.slice(5))) : tmpdir()
  return path.join(base, 'agent-files')
}

const EXTENSIONS: Record<string, string> = {
  'application/pdf': 'pdf',
  'image/png': 'png',
  'image/jpeg': 'jpg',
  'image/webp': 'webp',
  'text/csv': 'csv',
  'application/zip': 'zip',
  'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet': 'xlsx',
}

/** A filename safe to put in a header and show on screen. */
export function safeFileName(name: string, contentType: string): string {
  const cleaned = name
    .replace(/[\u0000-\u001f"\\/<>:|?*]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 120)
  const extension = EXTENSIONS[contentType.split(';')[0].trim().toLowerCase()]
  const base = cleaned || 'file'
  return extension && !base.toLowerCase().endsWith(`.${extension}`) && !/\.[a-z0-9]{2,5}$/i.test(base)
    ? `${base}.${extension}`
    : base
}

/** The name a route gave its download, if it gave one. */
export function nameFromDisposition(header: string | null): string | null {
  if (!header) return null
  const encoded = header.match(/filename\*\s*=\s*(?:UTF-8'')?([^;]+)/i)
  if (encoded) {
    try {
      return decodeURIComponent(encoded[1].trim().replace(/^"|"$/g, ''))
    } catch {
      // Fall through to the plain form.
    }
  }
  const plain = header.match(/filename\s*=\s*"?([^";]+)"?/i)
  return plain ? plain[1].trim() : null
}

async function sweep(dir: string): Promise<void> {
  try {
    const cutoff = Date.now() - KEEP_MS
    for (const entry of await readdir(dir)) {
      const full = path.join(dir, entry)
      const info = await stat(full).catch(() => null)
      if (info && info.mtimeMs < cutoff) await unlink(full).catch(() => {})
    }
  } catch {
    // Tidying up must never be the reason a file could not be saved.
  }
}

export async function saveAgentFile(bytes: Uint8Array, name: string, contentType: string): Promise<AgentFile> {
  if (bytes.byteLength > MAX_FILE_BYTES) throw new Error('That file is too large to hand over here.')
  const dir = directory()
  await mkdir(dir, { recursive: true })
  const id = randomBytes(16).toString('hex')
  const type = contentType.split(';')[0].trim().toLowerCase() || 'application/octet-stream'
  const meta: Meta = { name: safeFileName(name, type), contentType: type, sizeBytes: bytes.byteLength, createdAt: Date.now() }
  await writeFile(path.join(dir, `${id}.bin`), bytes)
  await writeFile(path.join(dir, `${id}.json`), JSON.stringify(meta))
  void sweep(dir)
  return { id, name: meta.name, contentType: meta.contentType, sizeBytes: meta.sizeBytes, url: `/api/agent/files/${id}` }
}

export async function readAgentFile(id: string): Promise<{ meta: Meta; bytes: Buffer } | null> {
  // The id is the only thing that reaches the filesystem, and only in this shape.
  if (!ID.test(id)) return null
  const dir = directory()
  try {
    const meta = JSON.parse(await readFile(path.join(dir, `${id}.json`), 'utf8')) as Meta
    const bytes = await readFile(path.join(dir, `${id}.bin`))
    return { meta, bytes }
  } catch {
    return null
  }
}
