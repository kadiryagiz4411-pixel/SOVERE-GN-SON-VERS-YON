import { isKnownAppPath, notFoundHtml } from './src/lib/appRoutes';

export const config = {
  matcher: ['/((?!api/|assets/|.*\\..*).*)'],
};

export default function middleware(request: Request) {
  const { pathname } = new URL(request.url);
  if (isKnownAppPath(pathname)) return;
  return new Response(notFoundHtml(), {
    status: 404,
    headers: {
      'content-type': 'text/html; charset=utf-8',
      'x-robots-tag': 'noindex, follow',
      'cache-control': 'no-store',
    },
  });
}
