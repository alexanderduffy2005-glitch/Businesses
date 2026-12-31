import { describe, expect, it } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import { releaseSteps } from './release';

const REAL = {
  VERCEL_ENV: 'production', VERCEL: '1', DATABASE_URL: 'postgres://x', MIGRATION_DATABASE_URL: 'x', AUTH_SECRET: 'a', CRON_SECRET: 'c', VAPI_WEBHOOK_SECRET: 'v', DEFAULT_VOICE_ID: 'd',
  SUPABASE_URL: 'https://x.supabase.co', SUPABASE_SERVICE_KEY: 'k', RECORDINGS_BUCKET: 'r', PUBLIC_BASE_URL: 'https://app.test',
};

describe('releasing a new version', () => {
  it('updates the database first, and only for the real app', () => {
    expect(releaseSteps(REAL)).toEqual({ migrate: true });
    expect(releaseSteps({ VERCEL_ENV: 'preview', MIGRATION_DATABASE_URL: 'x' })).toEqual({ migrate: false });
    expect(releaseSteps({})).toEqual({ migrate: false });
    expect(() => releaseSteps({ VERCEL_ENV: 'production' })).toThrow('MIGRATION_DATABASE_URL is not set');
  });
  it('stops if a setting is missing or misspelt, so the old version stays up', () => {
    expect(() => releaseSteps({ ...REAL, MESSAGING_MODE: 'Live' })).toThrow('MESSAGING_MODE must be test or live');
    expect(() => releaseSteps({ ...REAL, MESSAGING_MODE: 'live' })).toThrow('is not set');
    expect(() => releaseSteps({ ...REAL, RECORDINGS_BUCKET: '' })).toThrow('RECORDINGS_BUCKET is not set');
    expect(() => releaseSteps({ ...REAL, PUBLIC_BASE_URL: '' })).toThrow('PUBLIC_BASE_URL is not set');
    expect(() => releaseSteps({ ...REAL, PAYMENTS_MODE: 'live' })).toThrow('not available yet');
  });
  it.each(['DATABASE_URL', 'AUTH_SECRET', 'CRON_SECRET', 'VAPI_WEBHOOK_SECRET', 'DEFAULT_VOICE_ID'])('stops without %s, which every call or sign-in needs', (name) => {
    expect(() => releaseSteps({ ...REAL, [name]: '' })).toThrow(`${name} is not set`);
  });
  it('runs in London, every minute, through the release script', () => {
    const v = JSON.parse(fs.readFileSync(path.join(__dirname, '../../vercel.json'), 'utf8'));
    expect(v.regions).toEqual(['lhr1']);
    expect(Object.values(v.schedules)).toEqual([{ schedule: '* * * * *', path: '/api/notify' }]);
    expect(v.buildCommand).toContain('scripts/release.ts');
  });
});
