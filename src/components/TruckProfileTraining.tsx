'use client'

import { useMemo } from 'react'
import { useQuery } from '@tanstack/react-query'
import { Loader2, Truck } from 'lucide-react'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { PracticalTrainingSection } from '@/components/PracticalTrainingSection'
import { TheoryProgressReadout } from '@/components/TheoryProgressReadout'
import { useTheoryCredit } from '@/components/use-theory-credit'
import { formatNet } from '@/lib/theory-hours'
import type { UnitSignOff, UnitSignature } from '@/lib/practical-classes'

interface CalendarEvent {
  id: string
  title: string
  start_dt: string
  end_dt: string
  notes?: string
  subcalendar_ids: number[]
}

function isTruckPractical(title: string) {
  return /^Truck Class\s+\d+/i.test(title || '')
}

export function TruckProfileTraining({
  studentId,
  studentName,
  studentPhone,
  groupId,
  events,
  loadingEvents = false,
}: {
  studentId: string
  studentName: string
  studentPhone: string
  groupId: string
  events: CalendarEvent[]
  loadingEvents?: boolean
}) {
  const creditQuery = useTheoryCredit(studentId)
  const credit = creditQuery.data?.credit ?? null
  const { data: theoryProgress } = useQuery<{
    attendedNetMinutes: number
    attendedCount: number
    requiredSessions: number
    sessions: unknown[]
  } | null>({
    queryKey: ['profile-theory-progress', groupId, studentPhone],
    queryFn: async () => {
      const res = await fetch(`/api/theory/progress?groupId=${encodeURIComponent(groupId)}&phone=${encodeURIComponent(studentPhone)}`)
      if (!res.ok) return null
      return res.json()
    },
    enabled: !!groupId && !!studentPhone,
  })
  const { data: signatureData, isLoading: loadingSignatures } = useQuery<{ signatures: Array<{
    id: string
    eventId: string
    unitIndex: number | null
    signedAt: string
  }> }>({
    queryKey: ['truck-journey-signatures', studentPhone],
    queryFn: async () => {
      const res = await fetch(`/api/scheduling/signature?phone=${encodeURIComponent(studentPhone)}`)
      if (!res.ok) return { signatures: [] }
      return res.json()
    },
    enabled: !!studentPhone,
  })
  const { data: instructorSignData } = useQuery<{ signatures: Array<{
    eventId: string
    unitIndex?: number | null
  }> }>({
    queryKey: ['instructor-signatures', studentPhone],
    queryFn: async () => {
      const res = await fetch(`/api/scheduling/instructor-signature?phone=${encodeURIComponent(studentPhone)}`)
      if (!res.ok) return { signatures: [] }
      return res.json()
    },
    enabled: !!studentPhone,
  })

  const bookings = useMemo(() => (
    events
      .filter(event => isTruckPractical(event.title))
      .map(event => ({
        id: String(event.id),
        title: event.title,
        start: event.start_dt,
        end: event.end_dt,
        notes: event.notes || '',
        subcalendarId: event.subcalendar_ids?.[0] ?? null,
      }))
  ), [events])
  const studentSignatures = useMemo<UnitSignature[]>(() => (
    (signatureData?.signatures || []).map(signature => ({
      id: signature.id,
      eventId: String(signature.eventId),
      unitIndex: signature.unitIndex == null ? null : Number(signature.unitIndex),
      signedAt: signature.signedAt,
    }))
  ), [signatureData])
  const instructorSignatures = useMemo<UnitSignOff[]>(() => (
    (instructorSignData?.signatures || []).map(signature => ({
      eventId: String(signature.eventId),
      unitIndex: signature.unitIndex == null ? null : Number(signature.unitIndex),
      signedAt: 'signed',
      id: String(signature.eventId),
    }))
  ), [instructorSignData])

  const usingTheory = (theoryProgress?.sessions.length ?? 0) > 0
  const hoursLabel = usingTheory
    ? `${formatNet(theoryProgress!.attendedNetMinutes)} / 75 h`
    : '0 / 75 h'
  const detail = usingTheory
    ? `${theoryProgress!.attendedCount} / ${theoryProgress!.requiredSessions} classes`
    : null
  const hasLocalHours = usingTheory && theoryProgress!.attendedNetMinutes > 0

  return (
    <Card data-testid="truck-profile-training">
      <CardHeader className="space-y-4">
        <div>
          <p className="text-xs font-medium uppercase tracking-wider text-red-600">Class 1 program</p>
          <CardTitle className="mt-1 flex items-center gap-2 text-xl">
            <Truck className="h-5 w-5" /> Truck training
          </CardTitle>
        </div>
      </CardHeader>
      <CardContent className="space-y-6">
        <section aria-labelledby="profile-theory-progress">
          <div className="flex flex-wrap items-end justify-between gap-3">
            <div>
              <h3 id="profile-theory-progress" className="font-semibold">Theory training</h3>
              <p className="text-sm text-muted-foreground">
                {credit
                  ? 'Marked completed at another school. Hours here stay as recorded.'
                  : 'In-person theory at this school'}
              </p>
            </div>
            <TheoryProgressReadout
              credit={credit}
              hoursLabel={hoursLabel}
              detail={detail}
              hasLocalHours={hasLocalHours}
            />
          </div>
          {creditQuery.isError && (
            <p className="mt-2 text-sm text-destructive">The theory mark could not be loaded.</p>
          )}
        </section>

        {loadingEvents || loadingSignatures ? (
          <div className="flex items-center gap-2 py-6 text-sm text-muted-foreground">
            <Loader2 className="h-4 w-4 animate-spin" /> Loading practical classes
          </div>
        ) : (
          <PracticalTrainingSection
            bookings={bookings}
            studentSignatures={studentSignatures}
            instructorSignatures={instructorSignatures}
            studentName={studentName}
            studentPhone={studentPhone}
          />
        )}
      </CardContent>
    </Card>
  )
}
