'use client'

import { useState } from 'react'
import { useQueryClient } from '@tanstack/react-query'
import { Loader2 } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { useTheoryCredit } from '@/components/use-theory-credit'
import { THEORY_CREDIT_PROOF, type TheoryCreditSummary } from '@/lib/theory-credit/display'
import { todayToronto } from '@/lib/rsep1/values'

export interface SignupLicence {
  label: string
  src: string
}

export function TheoryCreditForm({
  studentId,
  licences = [],
  preview = false,
  initial = null,
}: {
  studentId: string
  licences?: SignupLicence[]
  preview?: boolean
  initial?: TheoryCreditSummary | null
}) {
  const queryClient = useQueryClient()
  const query = useTheoryCredit(studentId, !preview)
  const [schoolName, setSchoolName] = useState(initial?.previousSchoolName || '')
  const [completedOn, setCompletedOn] = useState(initial?.theoryCompletedOn || '')
  const [error, setError] = useState('')
  const [savedNote, setSavedNote] = useState('')
  const [busy, setBusy] = useState(false)
  const [syncedAt, setSyncedAt] = useState<string | null>(preview ? 'preview' : null)
  const [previewCredit, setPreviewCredit] = useState<TheoryCreditSummary | null>(initial)

  const live = preview ? previewCredit : (query.data?.credit ?? null)
  const serverStamp = preview ? 'preview' : (query.data ? (query.data.credit?.updatedAt ?? 'none') : null)
  if (!preview && query.data && serverStamp !== syncedAt) {
    const credit = query.data.credit
    setSyncedAt(serverStamp)
    setSchoolName(credit?.previousSchoolName || '')
    setCompletedOn(credit?.theoryCompletedOn || '')
  }

  const applySaved = (credit: TheoryCreditSummary | null) => {
    if (preview) {
      setPreviewCredit(credit)
      setSavedNote(credit ? 'Saved on this sample. Nothing was stored.' : 'Mark removed on this sample.')
      return
    }
    queryClient.setQueryData(['theory-credit', studentId], { credit })
    queryClient.invalidateQueries({ queryKey: ['theory-credits'] })
    setSavedNote(credit ? 'Saved.' : 'Mark removed.')
  }

  const save = async () => {
    setError('')
    setSavedNote('')
    if (!schoolName.trim()) {
      setError('Enter the previous school name')
      return
    }
    if (!completedOn) {
      setError('Enter the date theory was completed')
      return
    }
    if (preview) {
      applySaved({
        previousSchoolName: schoolName.trim(),
        theoryCompletedOn: completedOn,
        createdBy: initial?.createdBy ?? 'Sample staff',
        createdAt: initial?.createdAt ?? new Date().toISOString(),
        updatedAt: new Date().toISOString(),
      })
      return
    }
    setBusy(true)
    try {
      const res = await fetch(`/api/students/${studentId}/theory-credit`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          previousSchoolName: schoolName.trim(),
          theoryCompletedOn: completedOn,
        }),
      })
      const body = await res.json().catch(() => ({}))
      if (!res.ok) throw new Error(body.message || body.error || 'Could not save')
      applySaved(body.credit ?? null)
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not save')
    } finally {
      setBusy(false)
    }
  }

  const remove = async () => {
    if (!live) return
    if (!window.confirm('Remove the theory-completed-elsewhere mark? Signed classes and grades are not changed.')) return
    setError('')
    setSavedNote('')
    if (preview) {
      setSchoolName('')
      setCompletedOn('')
      applySaved(null)
      return
    }
    setBusy(true)
    try {
      const res = await fetch(`/api/students/${studentId}/theory-credit`, { method: 'DELETE' })
      const body = await res.json().catch(() => ({}))
      if (!res.ok) throw new Error(body.message || body.error || 'Could not remove the mark')
      setSchoolName('')
      setCompletedOn('')
      applySaved(null)
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not remove the mark')
    } finally {
      setBusy(false)
    }
  }

  return (
    <Card data-testid="theory-credit-form">
      <CardHeader>
        <CardTitle className="text-xl">Theory completed at another school</CardTitle>
        <p className="text-base text-muted-foreground">
          School name and the date theory was completed. This does not fill in grades.
        </p>
        {live?.createdBy && (
          <p className="text-sm text-muted-foreground">Marked by {live.createdBy}.</p>
        )}
      </CardHeader>
      <CardContent className="space-y-5">
        {!preview && query.isLoading && <Loader2 className="h-5 w-5 animate-spin text-muted-foreground" />}
        {!preview && query.isError && (
          <p className="text-sm text-destructive">{(query.error as Error).message}</p>
        )}

        <div className="space-y-2">
          <Label htmlFor="theory-credit-school" className="text-base">Previous school name</Label>
          <Input
            id="theory-credit-school"
            value={schoolName}
            onChange={event => setSchoolName(event.target.value)}
            className="h-12 text-base md:text-base"
            autoComplete="off"
          />
        </div>
        <div className="space-y-2">
          <Label htmlFor="theory-credit-date" className="text-base">Date theory was completed</Label>
          <Input
            id="theory-credit-date"
            type="date"
            max={todayToronto()}
            value={completedOn}
            onChange={event => setCompletedOn(event.target.value)}
            className="h-12 text-base md:text-base"
          />
        </div>

        <div className="space-y-3" data-testid="theory-credit-proof">
          <p className="text-base">{THEORY_CREDIT_PROOF}</p>
          {licences.length > 0 ? (
            <div className="flex flex-wrap gap-4">
              {licences.map(licence => (
                <a
                  key={licence.label}
                  href={licence.src}
                  target="_blank"
                  rel="noopener"
                  className="block max-w-48"
                >
                  {/* eslint-disable-next-line @next/next/no-img-element */}
                  <img src={licence.src} alt={licence.label} className="max-h-32 rounded-md border object-contain" />
                  <span className="mt-1 block text-sm underline">View {licence.label.toLowerCase()}</span>
                </a>
              ))}
            </div>
          ) : (
            <p className="text-sm text-muted-foreground">No learner licence was saved with this registration.</p>
          )}
        </div>

        {error && <p className="text-base text-destructive" role="alert">{error}</p>}
        {savedNote && <p className="text-base text-muted-foreground" data-testid="theory-credit-saved">{savedNote}</p>}

        <div className="flex flex-wrap gap-3">
          <Button type="button" className="h-12 px-6 text-base" disabled={busy} onClick={() => void save()}>
            {busy ? <Loader2 className="h-4 w-4 animate-spin" /> : 'Save'}
          </Button>
          {live && (
            <Button type="button" variant="outline" className="h-12 px-6 text-base" disabled={busy} onClick={() => void remove()}>
              Remove this mark
            </Button>
          )}
        </div>
      </CardContent>
    </Card>
  )
}
