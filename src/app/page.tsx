import { cookies } from 'next/headers'
import { redirect } from 'next/navigation'
import { StaffAssistant } from '@/components/assistant/staff-assistant'
import { resolveStaffSession } from '@/lib/admin-auth'

export const metadata = {
  title: 'Home · Qazi Groups',
  description: 'Staff homepage assistant for Qazi Driving School',
}

export default async function HomePage() {
  const cookieStore = await cookies()
  const session = await resolveStaffSession({ cookies: cookieStore })
  if (!session) redirect('/login')

  return (
    <main className="mx-auto flex h-[calc(100dvh-var(--platform-header-height,7.5rem))] w-full max-w-6xl flex-col overflow-hidden px-4 py-4 sm:px-6">
      <div className="platform-page-heading">
        <div>
          <h1>Home</h1>
          <p>Look up a student, add someone to a group, or draft a message. The schedule stays on its own tab.</p>
        </div>
      </div>
      <StaffAssistant />
    </main>
  )
}
