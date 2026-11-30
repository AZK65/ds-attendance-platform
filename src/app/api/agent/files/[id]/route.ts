import { NextRequest, NextResponse } from 'next/server'
import { staffOr401 } from '@/lib/assistant/auth'
import { readAgentFile } from '@/lib/agent/files'

export const dynamic = 'force-dynamic'

// Only these are shown in the page. Anything else is sent as a download, so a
// file can never run as a page on this site.
const INLINE = new Set(['application/pdf', 'image/png', 'image/jpeg', 'image/webp', 'image/gif'])

/** A file the agent produced. Staff only, like the rest of the agent. */
export async function GET(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const denied = await staffOr401(request)
  if (denied) return denied

  const { id } = await params
  const file = await readAgentFile(id)
  if (!file) {
    return NextResponse.json({ error: 'That file is no longer available. Ask for it again.' }, { status: 404 })
  }

  const download = request.nextUrl.searchParams.get('download') === '1' || !INLINE.has(file.meta.contentType)
  const name = encodeURIComponent(file.meta.name)
  return new NextResponse(new Uint8Array(file.bytes), {
    headers: {
      'Content-Type': INLINE.has(file.meta.contentType) ? file.meta.contentType : 'application/octet-stream',
      'Content-Length': String(file.bytes.byteLength),
      'Content-Disposition': `${download ? 'attachment' : 'inline'}; filename*=UTF-8''${name}`,
      'Cache-Control': 'private, no-store',
      'X-Content-Type-Options': 'nosniff',
    },
  })
}
