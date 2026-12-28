/** Where to go after signing in: a page on this site, or the home page. Browsers read "/\" and "/<tab>/" as "//", which is another site. */
export const safeNext = (v: unknown): string => (typeof v === 'string' && /^\/(?![/\\])[^\\\u0000-\u001f]*$/.test(v) ? v : '/');
