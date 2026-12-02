import { theoryElsewhereProgress } from '@/lib/theory-credit/display'

export function TheoryProgressReadout({
  credit,
  hoursLabel,
  detail,
  hasLocalHours = false,
}: {
  credit: { previousSchoolName: string; theoryCompletedOn: string } | null
  hoursLabel: string
  detail?: string | null
  hasLocalHours?: boolean
}) {
  if (!credit) {
    return (
      <div className="text-right" data-testid="theory-progress">
        <p className="font-semibold tabular-nums" data-testid="theory-progress-label">{hoursLabel}</p>
        {detail && <p className="text-xs text-muted-foreground">{detail}</p>}
      </div>
    )
  }

  return (
    <div className="text-right" data-testid="theory-progress">
      <p className="font-semibold" data-testid="theory-progress-label">
        {theoryElsewhereProgress(credit.previousSchoolName, credit.theoryCompletedOn)}
      </p>
      {hasLocalHours && (
        <p className="text-xs text-muted-foreground">Also recorded at this school: {hoursLabel}</p>
      )}
    </div>
  )
}
