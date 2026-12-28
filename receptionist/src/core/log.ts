/** Takes personal details out of everything logged: the host keeps logs, and logs outlive deletions. */
const UUID = /([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})/gi;
const EMAIL = /[^\s@/<>"'(),:;]+@[^\s@/<>"'(),:;]+\.[a-z]{2,}/gi;
const NUMBER = /(?<![\w.:-])(?:\+|0|44)\d?(?:[ ()-]{0,2}\d){8,14}(?!\w)/g;
/** Parts of an error or object that hold what was being saved. */
const PRIVATE = new Set(['query', 'params', 'parameters', 'detail', 'where', 'internalQuery']);

const words = (s: string) => s.replace(/Failed query:[\s\S]*/, 'Failed query').split(UUID)
  .map((part, i) => (i % 2 ? part : part.replace(EMAIL, '[email]').replace(NUMBER, '[number]'))).join('');

type Any = Record<string, unknown>;
const isDatabase = (e: unknown, depth = 0): boolean =>
  e instanceof Error && depth < 5 && ('query' in e || 'severity' in e || isDatabase(e.cause, depth + 1));

function error(e: Error, seen: Set<unknown>): string {
  const x = e as Error & Any;
  const facts = ['code', 'constraint', 'status'].filter((k) => typeof x[k] === 'string' || typeof x[k] === 'number').map((k) => `${k} ${x[k]}`);
  // Messages from the database, and from reading text that would not parse, quote people's details.
  const quoting = isDatabase(e) || e instanceof SyntaxError;
  const head = [e.name + (quoting || !e.message ? '' : `: ${words(e.message)}`), ...facts].join(', ');
  const stack = (e.stack ?? '').replace(e.message, '').split('\n').filter((l) => /^\s+at .*(:\d+\)?|\)|<anonymous>)$/.test(l)).map(words);
  const inside = [e.cause, ...(e instanceof AggregateError ? e.errors : [])].filter((c) => c !== undefined && c !== null);
  return [head, ...stack, ...inside.map((c) => `because of ${show(c, seen)}`)].join('\n');
}

function show(v: unknown, seen: Set<unknown>): string {
  if (typeof v === 'string') return words(v);
  if (typeof v !== 'object' || v === null) return String(v);
  if (seen.has(v) || seen.size > 50) return '…';
  seen.add(v);
  if (v instanceof Error) return error(v, seen);
  if (v instanceof Date) return v.toISOString();
  if (Array.isArray(v)) return `[${v.map((x) => show(x, seen)).join(', ')}]`;
  return `{ ${Object.entries(v).filter(([k]) => !PRIVATE.has(k)).map(([k, x]) => `${k}: ${show(x, seen)}`).join(', ')} }`;
}

export const scrub = (value: unknown): string => show(value, new Set());

const DONE = Symbol.for('receptionist.scrubbed');

/** From here on, everything written with this console is cleaned first. */
export function scrubConsole(c: Console = console): void {
  const marked = c as Console & { [DONE]?: true };
  if (marked[DONE]) return;
  marked[DONE] = true;
  for (const how of ['error', 'warn', 'log', 'info'] as const) {
    const write = c[how].bind(c);
    c[how] = (...args: unknown[]) => write(...args.map((a) => (typeof a === 'string' || (typeof a === 'object' && a !== null) ? scrub(a) : a)));
  }
}
