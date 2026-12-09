'use client'

import { useMemo, useState } from 'react'
import { useQuery } from '@tanstack/react-query'
import { AlertTriangle } from 'lucide-react'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { TruckExamResultDialog } from '@/components/TruckExamResultDialog'
import type { TruckProgressPayload } from '@/lib/truck-practical-progress'

function dayLabel(iso: string): string {
  const match = iso.match(/^(\d{4}-\d{2}-\d{2})/)
  return match ? match[1] : iso.slice(0, 10)
}

export function TruckExamStatus({ studentId }: { studentId: string }) {
  const [recording, setRecording] = useState<{ eventId: string; examDate: string } | null>(null)
  const roster = useQuery<TruckProgressPayload>({
    queryKey: ['truck-progress'],
    queryFn: async () => {
      const res = await fetch('/api/students/truck-progress', { cache: 'no-store' })
      if (!res.ok) throw new Error('Could not load practical progress')
      return res.json()
    },
  })
  const student = useMemo(() => {
    const id = Number(studentId)
    return roster.data?.students.find(row => row.externalStudentId === id) ?? null
  }, [roster.data, studentId])
  if (!student) return null
  const recorded = new Set(student.examAttempts.map(attempt => attempt.eventId))
  const unrecorded = student.pastExams.filter(exam => !recorded.has(exam.id))
  const showReminder = student.status === 'retake_needed'
  if (!student.examBadge && unrecorded.length === 0 && student.examAttempts.length === 0) return null

  return (
    <section className="border-t pt-4" data-testid="truck-exam-status">
      <div className="flex flex-wrap items-center gap-2">
        <h3 className="text-sm font-semibold">Road exam</h3>
        {student.status === 'retake_booked' && student.retakeBookedLabel ? (
          <Badge
            data-testid="retake-booked-badge"
            variant="outline"
            className="border-sky-200 bg-sky-50 text-sky-900"
          >
            {student.retakeBookedLabel}
          </Badge>
        ) : student.examBadge && (
          <Badge
            data-testid="exam-result-badge"
            variant="outline"
            className={student.status === 'done'
              ? 'border-green-200 bg-green-50 text-green-800'
              : 'border-rose-200 bg-rose-50 text-rose-900'}
          >
            {student.examBadge}
          </Badge>
        )}
      </div>
      {showReminder && (
        <p className="mt-2 flex items-start gap-2 rounded-md border border-rose-200 bg-rose-50 px-3 py-2 text-sm text-rose-950" data-testid="retake-reminder">
          <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
          A retake is needed and no retake exam is booked yet.
        </p>
      )}
      {student.examAttempts.length > 0 && (
        <ul className="mt-2 space-y-1 text-sm text-muted-foreground">
          {student.examAttempts.map(attempt => (
            <li key={`${attempt.eventId}-${attempt.examDate}`}>
              {attempt.examDate}: Inspection {attempt.inspectionPassed ? 'passed' : 'not passed'}, Practical {attempt.practicalPassed ? 'passed' : 'not passed'}
            </li>
          ))}
        </ul>
      )}
      {unrecorded.map(exam => (
        <Button
          key={exam.id}
          type="button"
          size="sm"
          variant="outline"
          className="mt-2"
          onClick={() => setRecording({ eventId: exam.id, examDate: dayLabel(exam.start) })}
        >
          Record result
        </Button>
      ))}
      {recording && (
        <TruckExamResultDialog
          open
          onOpenChange={open => { if (!open) setRecording(null) }}
          eventId={recording.eventId}
          examDate={recording.examDate}
          studentName={student.name}
          studentPhone={student.phone}
          externalStudentId={student.externalStudentId}
        />
      )}
    </section>
  )
}
