// @ts-check
import { defineConfig } from 'astro/config';
import { unified } from '@astrojs/markdown-remark';
import mdx from '@astrojs/mdx';
import sitemap from '@astrojs/sitemap';
import rehypeFrenchTypography from './src/utils/rehype-french-typography.mjs';
import { proxyCalendarRequest } from './src/utils/calendarProxy.mjs';

export default defineConfig({
  // Configuration GitHub Pages
  site: 'https://tommy579.github.io',
  base: '/marges',
  trailingSlash: 'ignore',
  integrations: [mdx(), sitemap()],
  prefetch: {
    prefetchAll: true,
    defaultStrategy: 'hover',
  },
  markdown: {
    syntaxHighlight: false,
    processor: unified({
      rehypePlugins: [rehypeFrenchTypography],
      remarkRehype: {
        footnoteLabel: 'Notes',
        footnoteLabelTagName: 'h2',
        footnoteBackLabel: 'Retour au texte',
      },
    }),
  },
  vite: {
    plugins: [
      {
        name: 'marges-calendar-proxy-dev',
        configureServer(server) {
          server.middlewares.use(async (req, res, next) => {
            if (!req.url || !req.url.includes('/api/calendar/proxy')) {
              return next();
            }
            const parsed = new URL(req.url, 'http://localhost');
            const targetUrl = parsed.searchParams.get('url') || '';
            const result = await proxyCalendarRequest(targetUrl);
            res.statusCode = result.status;
            res.setHeader('Content-Type', result.contentType);
            res.setHeader('X-Content-Type-Options', 'nosniff');
            res.end(result.body);
          });
        },
      },
    ],
  },
});
