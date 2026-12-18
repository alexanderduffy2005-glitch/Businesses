import 'server-only';
import type { Db } from './client';
import { connect } from './connect';

let dbPromise: Promise<Db> | undefined;

export function getDb(): Promise<Db> {
  const g = globalThis as unknown as { __db?: Promise<Db> };
  dbPromise ??= g.__db ??= connect();
  return dbPromise;
}
