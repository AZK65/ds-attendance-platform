'use client'

import { Suspense } from 'react'
import Link from 'next/link'
import { useSearchParams } from 'next/navigation'
import { Car, Truck, Users } from 'lucide-react'
import { TruckProfileTraining } from '@/components/TruckProfileTraining'
import { SaaqAttestationsCard } from '@/components/SaaqAttestationsCard'
import { TheoryCreditForm } from '@/components/TheoryCreditForm'
import { TheoryEvaluationsCard } from '@/components/TheoryEvaluationsCard'
import { TheoryProgressReadout } from '@/components/TheoryProgressReadout'
import { TransferBadge } from '@/components/TransferBadge'
import { Badge } from '@/components/ui/badge'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import {
  Table, TableBody, TableCell, TableHead, TableHeader, TableRow,
} from '@/components/ui/table'
import type { UnitSignature } from '@/lib/practical-classes'
import type { TheoryCreditSummary } from '@/lib/theory-credit/display'

/**
 * Sample screens for review. Names, phones, and the school are invented.
 * Nothing here reads the school database or sends a message.
 */

const SAMPLE_LICENCE = 'data:image/svg+xml,' + encodeURIComponent(
  '<svg xmlns="http://www.w3.org/2000/svg" width="240" height="140"><rect width="240" height="140" fill="#f4f4f5"/><text x="16" y="40" font-family="sans-serif" font-size="14">Sample learner licence</text><text x="16" y="70" font-family="sans-serif" font-size="16">Jordan Hale</text><text x="16" y="100" font-family="sans-serif" font-size="12">Not a real person</text></svg>',
)

const SAMPLE_CREDIT: TheoryCreditSummary = {
  previousSchoolName: 'Northline Driving School',
  theoryCompletedOn: null,
  createdBy: 'Sample staff',
  createdAt: '2026-12-01T15:00:00.000Z',
  updatedAt: '2026-12-01T15:00:00.000Z',
}

const SAMPLE_NOW = new Date('2026-12-02T15:00:00-05:00')

function sampleEvents() {
  const signed = Array.from({ length: 23 }, (_, index) => {
    const day = String((index % 27) + 1).padStart(2, '0')
    return {
      id: `signed-${index + 1}`,
      title: `Truck Class ${index + 1} (Auto) - Jordan Hale`,
      start_dt: `2026-10-${day}T09:00:00-04:00`,
      end_dt: `2026-10-${day}T11:00:00-04:00`,
      notes: 'Student: Jordan Hale\nPhone: 5145550108',
      subcalendar_ids: [1],
    }
  })
  return [
    ...signed,
    {
      id: 'unsigned-1',
      title: 'Truck Class 24 (Auto) - Jordan Hale',
      start_dt: '2026-11-20T13:00:00-05:00',
      end_dt: '2026-11-20T15:00:00-05:00',
      notes: 'Student: Jordan Hale\nPhone: 5145550108',
      subcalendar_ids: [1],
    },
  ]
}

const SAMPLE_EVENTS = sampleEvents()
const SAMPLE_SIGNATURES: UnitSignature[] = SAMPLE_EVENTS.slice(0, 23).map(event => ({
  id: `sig-${event.id}`,
  eventId: event.id,
  unitIndex: null,
  signedAt: event.end_dt,
}))

function SignView() {
  return (
    <main className="mx-auto max-w-5xl space-y-6 bg-background p-6 text-foreground">
      <p className="text-sm text-muted-foreground">Sample student · no group · not a real person</p>
      <section className="overflow-hidden rounded-xl border bg-card p-6">
        <div className="flex flex-wrap items-center gap-2">
          <h1 className="text-3xl font-semibold">Jordan Hale</h1>
          <Badge variant="outline"><Truck className="mr-1 h-3.5 w-3.5" /> Truck</Badge>
          <TransferBadge />
        </div>
        <p className="mt-2 text-sm text-muted-foreground">514-555-0108 · No group yet</p>
      </section>
      <TruckProfileTraining
        studentId="preview"
        studentName="Jordan Hale"
        studentPhone="5145550108"
        groupId=""
        previewCredit={SAMPLE_CREDIT}
        previewSignatures={SAMPLE_SIGNATURES}
        now={SAMPLE_NOW}
        events={SAMPLE_EVENTS}
      />
    </main>
  )
}

function FormView() {
  return (
    <main className="mx-auto max-w-3xl bg-background p-6 text-foreground">
      <p className="mb-4 text-sm text-muted-foreground">Sample form · not a real person</p>
      <TheoryCreditForm
        studentId="preview"
        preview
        initial={SAMPLE_CREDIT}
        licences={[{ label: 'Learner licence', src: SAMPLE_LICENCE }]}
      />
    </main>
  )
}

function ProgressView() {
  return (
    <main className="mx-auto max-w-5xl space-y-6 bg-background p-6 text-foreground">
      <p className="text-sm text-muted-foreground">Sample progress · not a real person</p>
      <Card>
        <CardHeader>
          <CardTitle>Theory training</CardTitle>
        </CardHeader>
        <CardContent>
          <div className="flex flex-wrap items-end justify-between gap-3">
            <p className="text-sm text-muted-foreground">Marked completed at another school. Hours here stay as recorded.</p>
            <TheoryProgressReadout
              credit={SAMPLE_CREDIT}
              hoursLabel="0 / 75 h"
              detail="0 / 15 classes"
            />
          </div>
        </CardContent>
      </Card>
      <TheoryEvaluationsCard studentId="preview" previewCredit={SAMPLE_CREDIT} />
      <SaaqAttestationsCard studentId="preview" previewCredit={SAMPLE_CREDIT} />
    </main>
  )
}

function FilterView() {
  const tabs = [
    { key: 'all', label: 'All', icon: Users, count: 2 },
    { key: 'car', label: 'Car', icon: Car, count: 0 },
    { key: 'truck', label: 'Truck', icon: Truck, count: 2 },
  ]
  return (
    <main className="mx-auto max-w-5xl bg-background p-6 text-foreground">
      <p className="mb-4 text-sm text-muted-foreground">Sample of the students list. No group yet rows stay under Truck. Transfer is a mark beside the name.</p>
      <Card>
        <CardHeader>
          <CardTitle className="flex items-center gap-2 text-lg">
            <Users className="h-5 w-5" /> Active Students
            <Badge variant="secondary">2</Badge>
          </CardTitle>
          <div className="mt-3 flex items-center gap-1 border-b">
            {tabs.map(tab => {
              const Icon = tab.icon
              const active = tab.key === 'truck'
              return (
                <button
                  key={tab.key}
                  type="button"
                  className={`flex items-center gap-1.5 border-b-2 px-3 py-2 text-sm font-medium -mb-px ${
                    active ? 'border-primary text-foreground' : 'border-transparent text-muted-foreground'
                  }`}
                >
                  <Icon className="h-4 w-4" />
                  {tab.label}
                  <Badge variant="secondary">{tab.count}</Badge>
                </button>
              )
            })}
          </div>
        </CardHeader>
        <CardContent>
          <div className="overflow-x-auto rounded-lg border">
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Name</TableHead>
                  <TableHead>Phone</TableHead>
                  <TableHead>Group</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                <TableRow>
                  <TableCell className="font-medium">
                    <span className="flex items-center gap-2">
                      Jordan Hale
                      <TransferBadge />
                    </span>
                  </TableCell>
                  <TableCell>514-555-0108</TableCell>
                  <TableCell>
                    <Badge variant="outline" className="border-amber-300 bg-amber-50 text-amber-700">
                      No group yet
                    </Badge>
                  </TableCell>
                </TableRow>
                <TableRow>
                  <TableCell className="font-medium">Avery Cole</TableCell>
                  <TableCell>514-555-0144</TableCell>
                  <TableCell>Truck intake</TableCell>
                </TableRow>
              </TableBody>
            </Table>
          </div>
        </CardContent>
      </Card>
      <p className="mt-4 text-sm">
        <Link href="/students" className="underline">Open the live students list</Link>
      </p>
    </main>
  )
}

function PreviewBody() {
  const view = useSearchParams().get('view') || 'sign'
  if (view === 'form') return <FormView />
  if (view === 'progress') return <ProgressView />
  if (view === 'filter') return <FilterView />
  return <SignView />
}

export default function TheoryTransferPreviewPage() {
  return (
    <Suspense>
      <PreviewBody />
    </Suspense>
  )
}
