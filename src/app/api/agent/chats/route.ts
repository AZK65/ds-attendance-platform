import { NextRequest, NextResponse } from 'next/server'
import { staffOr401 } from '@/lib/assistant/auth'
import { createChat, listChats } from '@/lib/agent/store'

export const dynamic = 'force-dynamic'

export async function GET(request: NextRequest) {
  const denied = await staffOr401(request)
  if (denied) return denied
  return NextResponse.json({ chats: await listChats() })
}

export async function POST(request: NextRequest) {
  const denied = await staffOr401(request)
  if (denied) return denied
  const chat = await createChat()
  return NextResponse.json({ chat: { id: chat.id, title: chat.title, updatedAt: chat.updatedAt } })
}
