import { Badge } from '@/components/ui/badge'

export function TransferBadge() {
  return (
    <Badge
      data-testid="transfer-badge"
      variant="outline"
      className="shrink-0 border-sky-200 bg-sky-100 font-medium text-sky-900 hover:bg-sky-100"
    >
      Transfer
    </Badge>
  )
}
