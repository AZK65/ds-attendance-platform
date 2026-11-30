import {
  Award,
  BarChart3,
  CalendarDays,
  ListChecks,
  MessageSquare,
  Search,
  User,
  Users,
  Wrench,
} from 'lucide-react'
import type { ComponentType } from 'react'

const ICONS: Record<string, ComponentType<{ className?: string }>> = {
  search: Search,
  users: Users,
  user: User,
  calendar: CalendarDays,
  chart: BarChart3,
  message: MessageSquare,
  award: Award,
  list: ListChecks,
}

export function ToolIcon({ icon, className = 'h-4 w-4' }: { icon: string; className?: string }) {
  const Component = ICONS[icon] || Wrench
  return <Component className={className} />
}
