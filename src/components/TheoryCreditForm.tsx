'use client'

import { useState } from 'react'
import { useQueryClient } from '@tanstack/react-query'
import { Loader2 } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Textarea } from '@/components/ui/textarea'
import { useTheoryCredit } from '@/components/use-theory-credit'
import type { TheoryCreditSummary } from '@/lib/theory-credit/display'
import { todayToronto } from '@/lib/rsep1/values'

function fileHref(studentId: string, fileId: string) {
  return `/api/students/${encodeURIComponent(studentId)}/theory-credit/files/${fileId}`
}

export function TheoryCreditForm({
  studentId,
  preview = false,
  initial = null,
}: {
  studentId: string
  preview?: boolean
  initial?: TheoryCreditSummary | null
}) {
  const queryClient = useQueryClient()
  const query = useTheoryCredit(studentId, !preview)
  const [schoolName, setSchoolName] = useState(initial?.previousSchoolName || '')
  const [schoolNumber, setSchoolNumber] = useState(initial?.previousSchoolNumber || '')
  const [completedOn, setCompletedOn] = useState(initial?.theoryCompletedOn || '')
  const [note, setNote] = useState(initial?.note || '')
  const [reason, setReason] = useState('')
  const [file, setFile] = useState<File | null>(null)
  const [fileKey, setFileKey] = useState(0)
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
    setSchoolNumber(credit?.previousSchoolNumber || '')
    setCompletedOn(credit?.theoryCompletedOn || '')
    setNote(credit?.note || '')
    setReason('')
    setFile(null)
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
    if (file && live?.proof?.available && !reason.trim()) {
      setError('A reason is required to replace the file')
      return
    }
    if (preview) {
      applySaved({
        previousSchoolName: schoolName.trim(),
        previousSchoolNumber: schoolNumber.trim() || null,
        theoryCompletedOn: completedOn,
        note: note.trim() || null,
        createdBy: initial?.createdBy ?? 'Sample staff',
        createdAt: initial?.createdAt ?? new Date().toISOString(),
        updatedAt: new Date().toISOString(),
        proof: file ? {
          id: 'preview-file',
          originalName: file.name,
          mimeType: file.type || 'application/octet-stream',
          sizeBytes: file.size,
          uploadedAt: new Date().toISOString(),
          available: false,
        } : (live?.proof ?? null),
      })
      setFile(null)
      setFileKey(key => key + 1)
      setReason('')
      return
    }
    setBusy(true)
    try {
      const res = file
        ? await fetch(`/api/students/${studentId}/theory-credit`, {
            method: 'POST',
            body: (() => {
              const form = new FormData()
              form.set('previousSchoolName', schoolName.trim())
              form.set('previousSchoolNumber', schoolNumber.trim())
              form.set('theoryCompletedOn', completedOn)
              form.set('note', note.trim())
              form.set('file', file)
              if (reason.trim()) form.set('reason', reason.trim())
              return form
            })(),
          })
        : await fetch(`/api/students/${studentId}/theory-credit`, {
            method: 'PUT',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              previousSchoolName: schoolName.trim(),
              previousSchoolNumber: schoolNumber.trim(),
              theoryCompletedOn: completedOn,
              note: note.trim(),
            }),
          })
      const body = await res.json().catch(() => ({}))
      if (!res.ok) throw new Error(body.message || body.error || 'Could not save')
      applySaved(body.credit ?? null)
      setFile(null)
      setFileKey(key => key + 1)
      setReason('')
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
      setSchoolNumber('')
      setCompletedOn('')
      setNote('')
      applySaved(null)
      return
    }
    setBusy(true)
    try {
      const res = await fetch(`/api/students/${studentId}/theory-credit`, { method: 'DELETE' })
      const body = await res.json().catch(() => ({}))
      if (!res.ok) throw new Error(body.message || body.error || 'Could not remove the mark')
      setSchoolName('')
      setSchoolNumber('')
      setCompletedOn('')
      setNote('')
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
          Use this when the student finished theory elsewhere and is here for practical classes only.
          It does not fill in grades.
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
          <Label htmlFor="theory-credit-number" className="text-base">School number</Label>
          <Input
            id="theory-credit-number"
            value={schoolNumber}
            onChange={event => setSchoolNumber(event.target.value)}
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
        <div className="space-y-2">
          <Label htmlFor="theory-credit-note" className="text-base">Note</Label>
          <Textarea
            id="theory-credit-note"
            value={note}
            onChange={event => setNote(event.target.value)}
            className="min-h-28 text-base md:text-base"
          />
        </div>
        <div className="space-y-2">
          <Label htmlFor="theory-credit-file" className="text-base">Proof, optional</Label>
          <p className="text-sm text-muted-foreground">PDF or photo. 10 MB maximum. Leave empty to keep the current file.</p>
          {live?.proof && (
            <p className="text-base" data-testid="theory-credit-proof">
              Current file: {live.proof.originalName}
              {live.proof.available && (
                <>
                  {' '}
                  <a className="underline" href={fileHref(studentId, live.proof.id)} target="_blank" rel="noopener">View</a>
                </>
              )}
            </p>
          )}
          <Input
            id="theory-credit-file"
            key={fileKey}
            type="file"
            accept=".pdf,.jpg,.jpeg,.png,.webp,.heic,.heif,application/pdf,image/jpeg,image/png,image/webp,image/heic"
            className="h-12 text-base md:text-base"
            onChange={event => setFile(event.target.files?.[0] || null)}
          />
          {live?.proof && (
            <div className="space-y-2">
              <Label htmlFor="theory-credit-reason" className="text-base">Reason, if replacing the file</Label>
              <Input
                id="theory-credit-reason"
                value={reason}
                onChange={event => setReason(event.target.value)}
                className="h-12 text-base md:text-base"
              />
            </div>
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
