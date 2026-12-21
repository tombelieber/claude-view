// Sync dark mode class, data-theme, colorScheme, and theme-color before first paint.
;(() => {
  var apply = (dark) => {
    var root = document.documentElement
    root.classList.toggle('dark', dark)
    root.dataset.theme = dark ? 'dark' : 'light'
    root.style.colorScheme = dark ? 'dark' : 'light'
    var meta = document.querySelector('meta[name="theme-color"]')
    if (meta) meta.setAttribute('content', dark ? '#030712' : '#ffffff')
  }
  var mql = window.matchMedia('(prefers-color-scheme: dark)')
  apply(mql.matches)
  mql.addEventListener('change', (e) => {
    apply(e.matches)
  })
})()
