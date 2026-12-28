/** Runs once when a copy of the server starts, before it answers anyone. */
export async function register(): Promise<void> {
  if (process.env.NEXT_RUNTIME !== 'nodejs' || process.env.NODE_ENV !== 'production') return;
  const { scrubConsole } = await import('./core/log');
  scrubConsole();
}
