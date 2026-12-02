import { Badge } from '@/components/ui/badge'

export function TransferBadge() {
  return (
    <Badge
      data-testid="transfer-badge"
      variant="outline"
      className="shrink-0 border-sky-200 bg-sky-50 px-1.5 py-0 text-xs font-medium text-sky-800 hover:bg-sky-50"
    >
      Transfer
    </Badge>
  )
}
