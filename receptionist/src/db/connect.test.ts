import { describe, expect, it } from 'vitest';
import { poolConfig } from './connect';

const PG = 'postgresql://user:p%40ss@aws-0-eu-west-2.pooler.supabase.com:6543/postgres';

describe('connecting to the real database', () => {
  it('checks the server really is ours', () => {
    expect(poolConfig({ DATABASE_URL: PG, DATABASE_CA: 'pem' })).toMatchObject({ ssl: { ca: 'pem', rejectUnauthorized: true }, max: 5 });
    expect(poolConfig({ DATABASE_URL: PG, DATABASE_CA: 'one\\ntwo' }).ssl).toMatchObject({ ca: 'one\ntwo' });
  });
  it('cannot be told by its address to skip that', () => {
    const c = poolConfig({ DATABASE_URL: `${PG}?sslmode=disable&ssl=false&sslrootcert=/x&application_name=app`, DATABASE_CA: 'pem' });
    expect(c.connectionString).toBe(`${PG}?application_name=app`);
  });
  it('refuses a distant database without its certificate, without showing the password', () => {
    expect(() => poolConfig({ DATABASE_URL: PG })).toThrow('DATABASE_CA is not set');
    expect(() => poolConfig({ DATABASE_URL: 'postgres://user:p ss@@:x' })).toThrow('DATABASE_URL is not a database address');
  });
  it('needs none on this computer', () => expect(poolConfig({ DATABASE_URL: 'postgres://u:p@localhost:5432/x' }).ssl).toBe(false));
  it('a test copy of the app never opens the live database', () => {
    for (const env of [{ VERCEL_ENV: 'preview' }, { VERCEL_ENV: 'development' }, { NODE_ENV: 'development' }]) {
      expect(() => poolConfig({ DATABASE_URL: PG, DATABASE_CA: 'pem', ...env })).toThrow('Test copies must not use the live database');
    }
    expect(() => poolConfig({ DATABASE_URL: PG, DATABASE_CA: 'pem', VERCEL_ENV: 'production', NODE_ENV: 'production' })).not.toThrow();
  });
});
