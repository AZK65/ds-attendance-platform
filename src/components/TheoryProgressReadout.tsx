import { THEORY_CREDIT_HOURS_LABEL, THEORY_ELSEWHERE_LABEL } from '@/lib/theory-credit/display'

export function TheoryProgressReadout({
  credit,
  hoursLabel,
  detail,
}: {
  credit: { previousSchoolName: string } | null
  hoursLabel: string
  detail?: string | null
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
      <p className="font-semibold tabular-nums" data-testid="theory-progress-label">{THEORY_CREDIT_HOURS_LABEL}</p>
      <p className="text-xs text-muted-foreground" data-testid="theory-elsewhere-label">{THEORY_ELSEWHERE_LABEL}</p>
      {credit.previousSchoolName.trim() && (
        <p className="text-xs text-muted-foreground">{credit.previousSchoolName.trim()}</p>
      )}
    </div>
  )
}
