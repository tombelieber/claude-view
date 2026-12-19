// NOTE: site URL and GitHub URL are also defined in src/data/site.ts (single source of truth).
// astro.config.mjs cannot import .ts directly, so values are duplicated here.
import sitemap from '@astrojs/sitemap'
import starlight from '@astrojs/starlight'
import tailwindcss from '@tailwindcss/vite'
import { defineConfig } from 'astro/config'

export default defineConfig({
  site: 'https://claudeview.ai',
  trailingSlash: 'always',
  redirects: {
    '/docs/guides/mcp-integration/': '/docs/guides/plugin/',
  },
  prefetch: {
    defaultStrategy: 'hover',
    prefetchAll: true,
  },
  experimental: {
    clientPrerender: true,
  },
  integrations: [
    starlight({
      title: 'claude-view',
      description: 'Mission Control for AI coding agents',
      disable404Route: true,
      social: [
        { icon: 'github', label: 'GitHub', href: 'https://github.com/tombelieber/claude-view' },
      ],
      sidebar: [
        {
          label: 'Getting Started',
          items: [
            { label: 'Introduction', slug: 'docs' },
            { label: 'Installation', slug: 'docs/installation' },
          ],
        },
        {
          label: 'Features',
          autogenerate: { directory: 'docs/features' },
        },
        {
          label: 'Guides',
          autogenerate: { directory: 'docs/guides' },
        },
        {
          label: 'Reference',
          autogenerate: { directory: 'docs/reference' },
        },
      ],
      customCss: ['./src/styles/starlight.css'],
      head: [
        { tag: 'meta', attrs: { name: 'theme-color', content: '#faf9f7' } },
        { tag: 'meta', attrs: { property: 'og:site_name', content: 'claude-view' } },
        {
          tag: 'meta',
          attrs: { property: 'og:image', content: 'https://claudeview.ai/og-image.png?v=2' },
        },
        { tag: 'meta', attrs: { property: 'og:image:type', content: 'image/png' } },
        { tag: 'meta', attrs: { property: 'og:image:width', content: '1200' } },
        { tag: 'meta', attrs: { property: 'og:image:height', content: '630' } },
        {
          tag: 'meta',
          attrs: {
            property: 'og:image:alt',
            content: 'claude-view — Mission Control for AI coding agents',
          },
        },
        { tag: 'meta', attrs: { name: 'twitter:card', content: 'summary_large_image' } },
        {
          tag: 'meta',
          attrs: { name: 'twitter:image', content: 'https://claudeview.ai/og-image.png?v=2' },
        },
        {
          tag: 'link',
          attrs: { rel: 'apple-touch-icon', sizes: '180x180', href: '/apple-touch-icon.png' },
        },
        { tag: 'link', attrs: { rel: 'manifest', href: '/site.webmanifest' } },
        {
          tag: 'script',
          attrs: { type: 'application/ld+json' },
          content: JSON.stringify({
            '@context': 'https://schema.org',
            '@type': 'TechArticle',
            isPartOf: {
              '@type': 'SoftwareApplication',
              name: 'claude-view',
              applicationCategory: 'DeveloperApplication',
            },
          }),
        },
        {
          tag: 'script',
          attrs: { type: 'application/ld+json' },
          content: JSON.stringify({
            '@context': 'https://schema.org',
            '@type': 'BreadcrumbList',
            itemListElement: [
              { '@type': 'ListItem', position: 1, name: 'Home', item: 'https://claudeview.ai/' },
              {
                '@type': 'ListItem',
                position: 2,
                name: 'Documentation',
                item: 'https://claudeview.ai/docs/',
              },
              { '@type': 'ListItem', position: 3, name: 'Current Page' },
            ],
          }),
        },
      ],
    }),
    sitemap(),
  ],
  vite: {
    plugins: [tailwindcss()],
  },
})
