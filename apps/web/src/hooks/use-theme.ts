import { useEffect } from 'react'
import { useAppStore } from '../store/app-store'

function getSystemPreference(): 'light' | 'dark' {
  if (typeof window === 'undefined') return 'light'
  return window.matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light'
}

export function useTheme() {
  const theme = useAppStore((s) => s.theme)
  const setTheme = useAppStore((s) => s.setTheme)
  const cycleTheme = useAppStore((s) => s.cycleTheme)

  const resolvedTheme: 'light' | 'dark' = theme === 'system' ? getSystemPreference() : theme

  // Apply dark class to <html> and listen for OS changes in system mode
  useEffect(() => {
    const root = document.documentElement

    function apply(resolved: 'light' | 'dark') {
      root.classList.toggle('dark', resolved === 'dark')
      root.dataset.theme = resolved
      root.style.colorScheme = resolved
      const meta = document.querySelector('meta[name="theme-color"]')
      if (meta) {
        meta.setAttribute('content', resolved === 'dark' ? '#030712' : '#f5f5f7')
      }
    }

    apply(resolvedTheme)

    if (theme === 'system') {
      const mql = window.matchMedia('(prefers-color-scheme: dark)')
      const onChange = (e: MediaQueryListEvent) => apply(e.matches ? 'dark' : 'light')
      mql.addEventListener('change', onChange)
      return () => mql.removeEventListener('change', onChange)
    }
  }, [theme, resolvedTheme])

  return { theme, resolvedTheme, setTheme, cycleTheme }
}
