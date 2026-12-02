import { NextResponse } from 'next/server'
import { Rsep1Error } from '@/lib/rsep1/errors'
import { TheoryCreditError } from './errors'

export function theoryCreditJson(error: unknown) {
  if (error instanceof TheoryCreditError || error instanceof Rsep1Error) {
    return NextResponse.json({ error: error.code, message: error.message }, { status: error.status })
  }
  console.error('[theory-credit]', error)
  return NextResponse.json({ error: 'theory_credit_failed', message: 'Could not save the theory mark' }, { status: 500 })
}
