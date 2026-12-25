import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { describe, it } from 'node:test';
import { CANONICAL_ORIGIN, resolveSeoMetadata, ROUTE_SEO_META } from '../src/utils/seo';
import { PUBLIC_PAGE_PATHS } from '../src/utils/publicPages';

describe('Search Console & SEO readiness', () => {
  it('defines indexable SEO metadata with canonical URLs for every public route and noindex for private workspace', () => {
    for (const [key, entry] of Object.entries(ROUTE_SEO_META)) {
      const resolved = resolveSeoMetadata(key as keyof typeof ROUTE_SEO_META);
      assert.ok(entry.title.length >= 20 && entry.title.length <= 65, `${key} title length invalid: ${entry.title.length}`);
      assert.ok(
        entry.description.length >= 115 && entry.description.length <= 165,
        `${key} description length out of snippet range: ${entry.description.length}`
      );
      assert.ok(resolved.canonicalUrl.startsWith(CANONICAL_ORIGIN), `${key} canonical missing origin`);
      if (key === 'portal') {
        assert.equal(resolved.robots, 'noindex, nofollow');
      } else {
        assert.equal(resolved.robots, 'index, follow');
      }
    }
  });

  it('serves a valid robots.txt and sitemap.xml covering every public route and /esheet', () => {
    const robots = fs.readFileSync(path.resolve(process.cwd(), 'public/robots.txt'), 'utf8');
    assert.match(robots, /User-agent:\s*\*/);
    assert.match(robots, /Disallow:\s*\/api\//);
    assert.match(robots, /Sitemap:\s*https:\/\/edunex\.pk\/sitemap\.xml/);

    const sitemap = fs.readFileSync(path.resolve(process.cwd(), 'public/sitemap.xml'), 'utf8');
    assert.match(sitemap, /<urlset xmlns="http:\/\/www\.sitemaps\.org\/schemas\/sitemap\/0\.9">/);
    for (const publicPath of Object.values(PUBLIC_PAGE_PATHS)) {
      const expectedLoc = `${CANONICAL_ORIGIN}${publicPath}`;
      assert.ok(sitemap.includes(`<loc>${expectedLoc}</loc>`), `sitemap.xml missing ${expectedLoc}`);
    }
    assert.ok(sitemap.includes(`<loc>${CANONICAL_ORIGIN}/esheet</loc>`), 'sitemap.xml missing /esheet');
  });
});
