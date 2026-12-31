/** The visitor's address, as the host reports it. */
export const requestIp = (headers: Headers | undefined): string => headers?.get('x-forwarded-for')?.split(',')[0]?.trim() || 'unknown';
