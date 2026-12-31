const plain = (s: string) => s.replace(/[’‘]/g, "'").replace(/\s+/g, ' ').trim().toLowerCase();
/** Whether two names match, whatever their capitals, spacing and style of apostrophe. */
export const sameName = (a: string, b: string): boolean => plain(a) !== '' && plain(a) === plain(b);
