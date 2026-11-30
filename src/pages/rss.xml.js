import rss from '@astrojs/rss';
import { getCollection } from 'astro:content';
import { SITE } from '../consts';
import { THEMES } from '../data/themes';
import { url } from '../utils/url';

export async function GET(context) {
  const textes = (await getCollection('textes', ({ data }) => !data.draft)).sort(
    (a, b) => b.data.date.valueOf() - a.data.date.valueOf(),
  );

  const siteRoot = new URL(url('/'), context.site);

  return rss({
    title: SITE.title,
    description: SITE.description,
    site: siteRoot,
    items: textes.map((t) => ({
      title: t.data.title,
      pubDate: t.data.date,
      description: t.data.summary,
      link: url(`/textes/${t.id}/`),
      categories: t.data.themes.map((th) => THEMES[th]?.label ?? th),
    })),
    customData: `<language>fr-fr</language>`,
    trailingSlash: true,
  });
}
