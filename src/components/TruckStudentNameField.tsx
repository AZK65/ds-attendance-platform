'use client'

import { useEffect, useRef, useState } from 'react'
import { useQuery } from '@tanstack/react-query'
import { Input } from '@/components/ui/input'
import { cn } from '@/lib/utils'

export interface TruckNameHit {
  name: string
  phone: string
  vehicleType: 'truck' | 'car'
  externalStudentId: number | null
}

export function TruckStudentNameField({
  name,
  onNameChange,
  onPick,
}: {
  name: string
  onNameChange: (name: string) => void
  onPick: (student: TruckNameHit) => void
}) {
  const [open, setOpen] = useState(false)
  const box = useRef<HTMLDivElement>(null)
  const query = name.trim()
  const suggestions = useQuery<{ students: TruckNameHit[] }>({
    queryKey: ['truck-student-suggest', query],
    queryFn: async () => {
      const res = await fetch(`/api/scheduling/truck-student-search?q=${encodeURIComponent(query)}`)
      if (!res.ok) return { students: [] }
      return res.json()
    },
    enabled: query.length >= 2,
  })
  const students = suggestions.data?.students || []

  useEffect(() => {
    const close = (event: MouseEvent) => {
      if (!box.current?.contains(event.target as Node)) setOpen(false)
    }
    window.addEventListener('mousedown', close)
    return () => window.removeEventListener('mousedown', close)
  }, [])

  return (
    <div ref={box} className="relative">
      <Input
        value={name}
        aria-label="Student name"
        aria-expanded={open && students.length > 0}
        aria-autocomplete="list"
        placeholder="Enter student name"
        onChange={event => {
          onNameChange(event.target.value)
          setOpen(true)
        }}
        onFocus={() => setOpen(true)}
      />
      {open && query.length >= 2 && students.length > 0 && (
        <ul role="listbox" data-testid="truck-student-suggest" className="absolute z-20 mt-1 max-h-64 w-full overflow-y-auto rounded-md border bg-popover p-1 shadow-md">
          {students.map(student => (
            <li key={`${student.phone}-${student.name}`}>
              <button
                type="button"
                role="option"
                className="flex w-full items-center justify-between gap-2 rounded-sm px-2 py-1.5 text-left text-sm hover:bg-accent"
                onMouseDown={event => event.preventDefault()}
                onClick={() => {
                  onPick(student)
                  setOpen(false)
                }}
              >
                <span className="min-w-0 truncate font-medium">{student.name}</span>
                <span className={cn('shrink-0 text-xs', student.vehicleType === 'truck' ? 'text-amber-700' : 'text-muted-foreground')}>
                  {student.vehicleType === 'truck' ? 'Truck' : 'Car'} · {student.phone}
                </span>
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  )
}
