'use client'

import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { ThemeProvider } from 'next-themes'
import { MotionConfig } from 'motion/react'
import { useState } from 'react'
import { usePathname } from 'next/navigation'
import { Navbar } from './Navbar'
import { SessionHeartbeat } from './SessionHeartbeat'
import { GlobalSearch } from './GlobalSearch'
import { AgentComposer } from './agent/agent-composer'

// Pages that should NOT show the navbar (public/student-facing)
const HIDE_NAVBAR_PATHS = ['/enroll', '/login', '/register', '/exam', '/book', '/study', '/preview']

export function Providers({ children }: { children: React.ReactNode }) {
  const pathname = usePathname()
  const hideNavbar = HIDE_NAVBAR_PATHS.some(path => pathname.startsWith(path))

  const [queryClient] = useState(
    () =>
      new QueryClient({
        defaultOptions: {
          queries: {
            staleTime: 5 * 60 * 1000,   // 5 min default — pages override with longer times
            gcTime: 30 * 60 * 1000,      // Keep unused cache for 30 min
            refetchOnWindowFocus: false,
          }
        }
      })
  )

  return (
    <ThemeProvider attribute="class" defaultTheme="system" enableSystem disableTransitionOnChange>
      <QueryClientProvider client={queryClient}>
        <MotionConfig reducedMotion="user">
          {hideNavbar ? children : (
            <div className="platform-shell">
              <a href="#platform-content" className="platform-skip-link">Skip to content</a>
              <Navbar />
              <GlobalSearch />
              <SessionHeartbeat />
              {/* pb-28 keeps the last row of any page clear of the floating composer. */}
              <div id="platform-content" tabIndex={-1} className="pb-28">{children}</div>
              <AgentComposer />
            </div>
          )}
        </MotionConfig>
      </QueryClientProvider>
    </ThemeProvider>
  )
}
