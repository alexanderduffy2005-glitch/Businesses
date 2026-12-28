import { describe, expect, it } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import { releaseSteps } from './release';

describe('releasing a new version', () => {
  it('updates the database first, and only for the real app', () => {
    expect(releaseSteps({ VERCEL_ENV: 'production', MIGRATION_DATABASE_URL: 'x' })).toEqual({ migrate: true });
    expect(releaseSteps({ VERCEL_ENV: 'preview', MIGRATION_DATABASE_URL: 'x' })).toEqual({ migrate: false });
    expect(releaseSteps({})).toEqual({ migrate: false });
    expect(() => releaseSteps({ VERCEL_ENV: 'production' })).toThrow('MIGRATION_DATABASE_URL is not set');
  });
  it('runs in London, every minute, through the release script', () => {
    const v = JSON.parse(fs.readFileSync(path.join(__dirname, '../../vercel.json'), 'utf8'));
    expect(v.regions).toEqual(['lhr1']);
    expect(Object.values(v.schedules)).toEqual([{ schedule: '* * * * *', path: '/api/notify' }]);
    expect(v.buildCommand).toContain('scripts/release.ts');
  });
});
