'use client'

import { useMemo } from 'react'
import { useQuery } from '@tanstack/react-query'
import { Loader2, Truck } from 'lucide-react'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { PracticalTrainingSection } from '@/components/PracticalTrainingSection'
import { ProjectedFinishSection } from '@/components/ProjectedFinishCard'
import { TruckExamStatus } from '@/components/TruckExamStatus'
import { TheoryProgressReadout } from '@/components/TheoryProgressReadout'
import { useTheoryCredit } from '@/components/use-theory-credit'
import { formatNet } from '@/lib/theory-hours'
import { programProgressLines, recordedTheoryHours, type TheoryCreditSummary } from '@/lib/theory-credit/display'
import { summarizePractical, type UnitSignOff, type UnitSignature } from '@/lib/practical-classes'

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
  previewCredit,
  previewSignatures,
  initialOpenKey = null,
  now,
}: {
  studentId: string
  studentName: string
  studentPhone: string
  groupId: string
  events: CalendarEvent[]
  loadingEvents?: boolean
  /** When set, skip the credit request and use this mark. Null means not marked. */
  previewCredit?: TheoryCreditSummary | null
  previewSignatures?: UnitSignature[]
  initialOpenKey?: string | null
  now?: Date
}) {
  const preview = previewCredit !== undefined
  const creditQuery = useTheoryCredit(studentId, !preview)
  const credit = preview ? previewCredit : (creditQuery.data?.credit ?? null)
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
    enabled: !preview && !!groupId && !!studentPhone,
  })
  const { data: signatureData, isLoading: loadingSignatures } = useQuery<{ signatures: UnitSignature[] }>({
    queryKey: ['truck-journey-signatures', studentPhone],
    queryFn: async () => {
      const res = await fetch(`/api/scheduling/signature?phone=${encodeURIComponent(studentPhone)}`)
      if (!res.ok) return { signatures: [] }
      return res.json()
    },
    enabled: !preview && !!studentPhone,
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
    enabled: !preview && !!studentPhone,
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
  const studentSignatures = useMemo<UnitSignature[]>(() => {
    if (previewSignatures) return previewSignatures
    return (signatureData?.signatures || []).map(signature => ({
      id: signature.id,
      eventId: String(signature.eventId),
      unitIndex: signature.unitIndex == null ? null : Number(signature.unitIndex),
      signedAt: signature.signedAt,
    }))
  }, [previewSignatures, signatureData])
  const instructorSignatures = useMemo<UnitSignOff[]>(() => (
    preview
      ? []
      : (instructorSignData?.signatures || []).map(signature => ({
        eventId: String(signature.eventId),
        unitIndex: signature.unitIndex == null ? null : Number(signature.unitIndex),
        signedAt: 'signed',
        id: String(signature.eventId),
      }))
  ), [preview, instructorSignData])
  const practicalSummary = useMemo(
    () => summarizePractical(bookings, studentSignatures),
    [bookings, studentSignatures],
  )

  const usingTheory = (theoryProgress?.sessions.length ?? 0) > 0
  const localTheoryHours = usingTheory ? theoryProgress!.attendedNetMinutes / 60 : 0
  const theoryHours = recordedTheoryHours(!!credit, localTheoryHours)
  const program = programProgressLines(theoryHours, practicalSummary.programHours)
  const hoursLabel = usingTheory
    ? `${formatNet(theoryProgress!.attendedNetMinutes)} / 75 h`
    : '0 / 75 h'
  const detail = usingTheory
    ? `${theoryProgress!.attendedCount} / ${theoryProgress!.requiredSessions} classes`
    : null
  const waiting = !preview && (loadingEvents || loadingSignatures)

  return (
    <Card data-testid="truck-profile-training">
      <CardHeader className="space-y-4">
        <div className="flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
          <div>
            <p className="text-xs font-medium uppercase tracking-wider text-red-600">Class 1 program</p>
            <CardTitle className="mt-1 flex items-center gap-2 text-xl">
              <Truck className="h-5 w-5" /> Truck journey
            </CardTitle>
          </div>
          <div className="text-left sm:text-right">
            <p className="text-2xl font-semibold tabular-nums" data-testid="program-hours">
              {program.hoursLine.replace(' of 125 h', '')} <span className="text-sm font-normal text-muted-foreground">of 125 h</span>
            </p>
            <p className="text-xs text-muted-foreground" data-testid="program-percent">{program.percentLine}</p>
          </div>
        </div>
        <div className="h-2 overflow-hidden rounded-full bg-muted" aria-label={`${program.percent}% complete`}>
          <div className="h-full rounded-full bg-red-600 transition-all duration-700 ease-[cubic-bezier(0.32,0.72,0,1)]" style={{ width: `${program.percent}%` }} />
        </div>
      </CardHeader>
      <CardContent className="space-y-6">
        <section aria-labelledby="profile-theory-progress">
          <div className="flex flex-wrap items-end justify-between gap-3">
            <div>
              <h3 id="profile-theory-progress" className="font-semibold">Theory training</h3>
              <p className="text-sm text-muted-foreground">
                {credit ? 'Completed at another school' : 'In-person theory at this school'}
              </p>
            </div>
            <TheoryProgressReadout credit={credit} hoursLabel={hoursLabel} detail={detail} />
          </div>
          {!preview && creditQuery.isError && (
            <p className="mt-2 text-sm text-destructive">The theory mark could not be loaded.</p>
          )}
        </section>

        {waiting ? (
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
            now={now}
            initialOpenKey={initialOpenKey}
          />
        )}
        {!preview && <TruckExamStatus studentId={studentId} />}
        {!preview && <ProjectedFinishSection studentId={studentId} />}
      </CardContent>
    </Card>
  )
}
