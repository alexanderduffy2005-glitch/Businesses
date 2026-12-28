import { afterEach, describe, expect, it, vi } from 'vitest';
import type { Business } from '@/db/schema';
import { getSenders } from './senders';
import { textSenderFor } from './text-sender';

afterEach(() => vi.unstubAllEnvs());
const LIVE = {
  MESSAGING_MODE: 'live', PUBLIC_BASE_URL: 'https://app.test', TWILIO_ACCOUNT_SID: 'AC', TWILIO_API_KEY: 'k', TWILIO_API_SECRET: 's', TWILIO_VOICE_API_KEY: 'k', TWILIO_VOICE_API_SECRET: 's',
  EMAIL_FROM: 'a@b.test', SES_CONFIGURATION_SET: 'c', SES_ACCESS_KEY_ID: 'k', SES_SECRET_ACCESS_KEY: 's', VAPI_API_KEY: 'v',
};

describe('what messages go through', () => {
  it('is pretend unless told otherwise, and a word it does not know is refused', () => {
    vi.stubEnv('MESSAGING_MODE', '');
    expect(getSenders()).toMatchObject({ sms: { name: 'test' }, email: { name: 'test' }, dialler: { name: 'test' } });
    vi.stubEnv('MESSAGING_MODE', 'Live');
    expect(() => getSenders()).toThrow('MESSAGING_MODE must be test or live');
  });
  it('is real when switched on', () => expect(getSenders(LIVE)).toMatchObject({ sms: { name: 'twilio' }, email: { name: 'ses' }, dialler: { name: 'vapi' } }));
  it.each(Object.keys(LIVE).filter((k) => k !== 'MESSAGING_MODE'))('live without %s says so, and never pretends', (k) => {
    expect(() => getSenders({ ...LIVE, [k]: ' ' })).toThrow(`${k} is not set`);
  });
});

it('a text comes from the name chosen, or one made from the business’s name', () => {
  const from = (name: string, textSender: string | null = null) => textSenderFor({ name, textSender } as Business);
  expect(from('Salon One', 'SalonLondon')).toBe('SalonLondon');
  expect(from('Salon One')).toBe('SalonOne');
  expect(from("Zoë's Hair & Beauty")).toBe('ZoesHairBea');
  expect(from('1 2 3')).toBe('Reception');
  expect(from('美容')).toBe('Reception');
});
