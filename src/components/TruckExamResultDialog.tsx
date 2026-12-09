'use client'

import { useState } from 'react'
import { useMutation, useQueryClient } from '@tanstack/react-query'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { Checkbox } from '@/components/ui/checkbox'

export function TruckExamResultDialog({
  open,
  onOpenChange,
  eventId,
  studentName,
  studentPhone,
  examDate,
  externalStudentId = null,
}: {
  open: boolean
  onOpenChange: (open: boolean) => void
  eventId: string
  studentName: string
  studentPhone: string
  examDate: string
  externalStudentId?: number | null
}) {
  const queryClient = useQueryClient()
  const [inspectionPassed, setInspectionPassed] = useState(false)
  const [practicalPassed, setPracticalPassed] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const save = useMutation({
    mutationFn: async () => {
      const res = await fetch('/api/scheduling/truck-exam-result', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          eventId,
          studentName,
          studentPhone,
          examDate,
          inspectionPassed,
          practicalPassed,
          externalStudentId,
        }),
      })
      const body = await res.json().catch(() => ({}))
      if (!res.ok) throw new Error(body.message || 'Could not save the result')
    },
    onSuccess: async () => {
      await queryClient.invalidateQueries({ queryKey: ['truck-progress'] })
      await queryClient.invalidateQueries({ queryKey: ['truck-exam-result'] })
      setInspectionPassed(false)
      setPracticalPassed(false)
      setError(null)
      onOpenChange(false)
    },
    onError: (err: Error) => setError(err.message),
  })

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-md" data-testid="record-exam-result">
        <DialogHeader>
          <DialogTitle>Record result</DialogTitle>
          <DialogDescription>{studentName} · {examDate}</DialogDescription>
        </DialogHeader>
        <div className="space-y-3">
          <label className="flex items-center gap-2 text-sm">
            <Checkbox checked={inspectionPassed} onCheckedChange={value => setInspectionPassed(value === true)} />
            Inspection passed
          </label>
          <label className="flex items-center gap-2 text-sm">
            <Checkbox checked={practicalPassed} onCheckedChange={value => setPracticalPassed(value === true)} />
            Practical passed
          </label>
          <p className="text-xs text-muted-foreground">Both boxes mean Passed. One box means a retake of the other part.</p>
          {error && <p className="text-sm text-destructive">{error}</p>}
          <Button type="button" onClick={() => save.mutate()} disabled={save.isPending}>
            {save.isPending ? 'Saving…' : 'Save result'}
          </Button>
        </div>
      </DialogContent>
    </Dialog>
  )
}
