import type { PublicPageId } from './publicPages';

export const CANONICAL_ORIGIN = 'https://edunex.pk';

export type SeoRouteKey = PublicPageId | 'esheet' | 'portal';

export interface SeoMetadata {
  title: string;
  description: string;
  canonicalPath: string;
  canonicalUrl: string;
  robots: 'index, follow' | 'noindex, nofollow';
}

export const ROUTE_SEO_META: Record<SeoRouteKey, Omit<SeoMetadata, 'canonicalUrl'>> = {
  home: {
    title: 'EduNex — School & Academy Management Platform',
    description:
      'Manage attendance, grading, timetables, fee ledgers, payroll, PDF report cards, and free board-pattern E-Sheets for schools and academies.',
    canonicalPath: '/',
    robots: 'index, follow',
  },
  esheet: {
    title: 'Free Board-Pattern Branded E-Sheets — EduNex',
    description:
      'Customize and download free BISE board-pattern Science and Mathematics answer booklets with your school name, logo, and watermark on EduNex.',
    canonicalPath: '/esheet',
    robots: 'index, follow',
  },
  plans: {
    title: 'Plans & Campus Pricing — EduNex',
    description:
      'Explore transparent EduNex plans for schools, colleges, and coaching academies with offline sync, WhatsApp alerts, grading, and fee management.',
    canonicalPath: '/plans',
    robots: 'index, follow',
  },
  about: {
    title: 'About EduNex — Offline-Ready School Software',
    description:
      'Learn how EduNex helps principals, teachers, students, and parents run daily academics, attendance, and finance from one calm workspace.',
    canonicalPath: '/about',
    robots: 'index, follow',
  },
  create: {
    title: 'Create Your Campus Workspace — EduNex',
    description:
      'Set up your school, college, or academy portal on EduNex in minutes with role-based access for admins, teachers, students, and parents.',
    canonicalPath: '/register',
    robots: 'index, follow',
  },
  login: {
    title: 'Sign In to Your Campus Portal — EduNex',
    description:
      'Access your EduNex campus workspace to track student attendance, grades, weekly timetables, fee vouchers, and teacher schedules.',
    canonicalPath: '/login',
    robots: 'index, follow',
  },
  contact: {
    title: 'Contact & Security — EduNex',
    description:
      'Reach the EduNex campus onboarding team for support, security inquiries, account recovery, and multi-campus deployment help.',
    canonicalPath: '/contact',
    robots: 'index, follow',
  },
  privacy: {
    title: 'Privacy Policy — EduNex',
    description:
      'Read how EduNex protects institutional data, student records, authentication credentials, and campus privacy across web and mobile.',
    canonicalPath: '/privacy',
    robots: 'index, follow',
  },
  terms: {
    title: 'Terms of Service — EduNex',
    description:
      'Review the EduNex Terms of Service governing campus workspaces, administrator accounts, subscriptions, and acceptable platform use.',
    canonicalPath: '/terms',
    robots: 'index, follow',
  },
  portal: {
    title: 'Campus Workspace — EduNex',
    description:
      'Signed-in EduNex institutional workspace for campus administration, attendance, grading, fees, payroll, and academic reporting.',
    canonicalPath: '/',
    robots: 'noindex, nofollow',
  },
};

export function resolveSeoMetadata(
  routeKey: SeoRouteKey,
  origin: string = CANONICAL_ORIGIN
): SeoMetadata {
  const cleanOrigin = (origin || CANONICAL_ORIGIN).replace(/\/+$/, '') || CANONICAL_ORIGIN;
  const entry = ROUTE_SEO_META[routeKey] ?? ROUTE_SEO_META.home;
  return {
    ...entry,
    canonicalUrl: `${cleanOrigin}${entry.canonicalPath}`,
  };
}

function upsertMetaTag(
  selectorAttr: 'name' | 'property',
  attrValue: string,
  content: string
): void {
  if (typeof document === 'undefined' || !document.head) return;
  let el = document.head.querySelector(`meta[${selectorAttr}="${attrValue}"]`) as HTMLMetaElement | null;
  if (!el) {
    el = document.createElement('meta');
    el.setAttribute(selectorAttr, attrValue);
    document.head.appendChild(el);
  }
  if (el.getAttribute('content') !== content) {
    el.setAttribute('content', content);
  }
}

function upsertCanonicalLink(href: string): void {
  if (typeof document === 'undefined' || !document.head) return;
  let el = document.head.querySelector('link[rel="canonical"]') as HTMLLinkElement | null;
  if (!el) {
    el = document.createElement('link');
    el.setAttribute('rel', 'canonical');
    document.head.appendChild(el);
  }
  if (el.getAttribute('href') !== href) {
    el.setAttribute('href', href);
  }
}

export function applyDocumentSeo(
  routeKey: SeoRouteKey,
  origin?: string
): SeoMetadata {
  const resolvedOrigin =
    origin ||
    (typeof window !== 'undefined' && window.location?.origin
      ? window.location.origin
      : CANONICAL_ORIGIN);

  const seo = resolveSeoMetadata(routeKey, resolvedOrigin);

  if (typeof document !== 'undefined') {
    if (document.title !== seo.title) {
      document.title = seo.title;
    }
    upsertMetaTag('name', 'description', seo.description);
    upsertMetaTag('name', 'robots', seo.robots);
    upsertCanonicalLink(seo.canonicalUrl);

    upsertMetaTag('property', 'og:title', seo.title);
    upsertMetaTag('property', 'og:description', seo.description);
    upsertMetaTag('property', 'og:url', seo.canonicalUrl);

    upsertMetaTag('name', 'twitter:title', seo.title);
    upsertMetaTag('name', 'twitter:description', seo.description);
  }

  return seo;
}
