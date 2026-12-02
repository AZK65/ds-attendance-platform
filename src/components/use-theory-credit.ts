'use client'

import { useQuery } from '@tanstack/react-query'
import type { TheoryCreditSummary } from '@/lib/theory-credit/display'

export function useTheoryCredit(studentId: string, enabled = true) {
  return useQuery<{ credit: TheoryCreditSummary | null }>({
    queryKey: ['theory-credit', studentId],
    queryFn: async () => {
      const res = await fetch(`/api/students/${studentId}/theory-credit`)
      const body = await res.json().catch(() => ({}))
      if (!res.ok) throw new Error(body.message || body.error || 'Could not load the theory mark')
      return body
    },
    enabled: enabled && !!studentId,
  })
}
