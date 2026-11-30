import { NextRequest, NextResponse } from 'next/server'
import { staffOr401 } from '@/lib/assistant/auth'
import { deleteChat, loadChat } from '@/lib/agent/store'

export const dynamic = 'force-dynamic'

export async function GET(request: NextRequest, { params }: { params: Promise<{ chatId: string }> }) {
  const denied = await staffOr401(request)
  if (denied) return denied

  const { chatId } = await params
  const chat = await loadChat(chatId)
  if (!chat) return NextResponse.json({ error: 'Chat not found' }, { status: 404 })

  // `messages` is the model's own conversation; the UI only needs the steps.
  return NextResponse.json({
    chat: { id: chat.id, title: chat.title, language: chat.language, steps: chat.steps, updatedAt: chat.updatedAt },
  })
}

export async function DELETE(request: NextRequest, { params }: { params: Promise<{ chatId: string }> }) {
  const denied = await staffOr401(request)
  if (denied) return denied

  const { chatId } = await params
  await deleteChat(chatId)
  return NextResponse.json({ success: true })
}
