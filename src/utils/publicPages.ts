export type PublicPageId = 'home' | 'login' | 'create' | 'about' | 'privacy' | 'terms' | 'contact';

export const PUBLIC_PAGE_PATHS: Record<PublicPageId, string> = {
  home: '/',
  login: '/login',
  create: '/register',
  about: '/about',
  privacy: '/privacy',
  terms: '/terms',
  contact: '/contact',
};

export const PUBLIC_INFO_NAV: Array<{ id: Exclude<PublicPageId, 'home' | 'login' | 'create'>; label: string }> = [
  { id: 'about', label: 'About' },
  { id: 'privacy', label: 'Privacy Policy' },
  { id: 'terms', label: 'Terms of Service' },
  { id: 'contact', label: 'Contact & Security' },
];

export function resolvePublicPageFromPathname(pathname: string): PublicPageId {
  const clean = (pathname || '/').replace(/\/+$/, '').toLowerCase() || '/';
  switch (clean) {
    case '/login':
    case '/signin':
    case '/sign-in':
      return 'login';
    case '/register':
    case '/signup':
    case '/sign-up':
    case '/create-admin':
      return 'create';
    case '/about':
    case '/about-us':
      return 'about';
    case '/privacy':
    case '/privacy-policy':
      return 'privacy';
    case '/terms':
    case '/terms-of-service':
    case '/tos':
      return 'terms';
    case '/contact':
    case '/security':
    case '/help':
    case '/support':
      return 'contact';
    default:
      return 'home';
  }
}

export function isLegalOrInfoPage(page: PublicPageId): page is 'about' | 'privacy' | 'terms' | 'contact' {
  return page === 'about' || page === 'privacy' || page === 'terms' || page === 'contact';
}
