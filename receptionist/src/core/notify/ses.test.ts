import { describe, expect, it, vi } from 'vitest';
import { sesApi } from './ses';
import type { Content } from './types';

const env = { MESSAGING_MODE: 'live', EMAIL_FROM: 'bookings@mail.app.test', SES_CONFIGURATION_SET: 'app', SES_ACCESS_KEY_ID: 'a', SES_SECRET_ACCESS_KEY: 'b' };
const email: Content = { to: 'emma@example.com', fromName: 'Salon One', sender: null, replyTo: 'owner@example.com', subject: 'Booked', text: 'plain', html: '<p>rich</p>' };
const answering = (answer: () => unknown) => { const send = vi.fn(async (c: { input: Record<string, unknown> }) => { void c; return answer(); }); return { send, api: sesApi(env, { send } as never) }; };
const failure = (name: string, httpStatusCode?: number) => () => { throw Object.assign(new Error('emma@example.com is bad'), { name, $metadata: { httpStatusCode } }); };

describe('real emails', () => {
  it('come from our domain in the business’s name, and replies go to the business', async () => {
    const { api, send } = answering(() => ({ MessageId: 'M1' }));
    expect(await api.send(email, 'k')).toEqual({ ok: true, id: 'M1' });
    expect(send.mock.calls[0][0].input).toEqual({
      FromEmailAddress: '"Salon One" <bookings@mail.app.test>', Destination: { ToAddresses: ['emma@example.com'] }, ReplyToAddresses: ['owner@example.com'],
      ConfigurationSetName: 'app',
      Content: { Simple: { Subject: { Data: 'Booked', Charset: 'UTF-8' }, Body: { Text: { Data: 'plain', Charset: 'UTF-8' }, Html: { Data: '<p>rich</p>', Charset: 'UTF-8' } } } },
    });
  });
  it('a name cannot add a second address or header', async () => {
    const from = async (fromName: string) => { const { api, send } = answering(() => ({ MessageId: 'M1' })); await api.send({ ...email, fromName }, 'k'); return String(send.mock.calls[0][0].input.FromEmailAddress); };
    expect(await from('Salon", evil@x.com\r\nBcc: <all@x.com>\\')).toBe('"Salon, evil@x.com Bcc: all@x.com" <bookings@mail.app.test>');
    const accented = await from('Café Zoë — hair & beauty for everyone in and around Stoke Newington, London');
    expect(accented).toMatch(/^(=\?UTF-8\?B\?[A-Za-z0-9+/=]+\?= ?)+ <bookings@mail\.app\.test>$/);
    const words = accented.match(/=\?[^ ]+\?=/g)!;
    expect(words.every((w) => w.length <= 75)).toBe(true);
    expect(words.map((w) => Buffer.from(w.slice(10, -2), 'base64').toString()).join('')).toBe('Café Zoë — hair & beauty for everyone in and around Stoke Newington, London');
  });
  it('a refusal is certain, and keeps the address out of what we save', async () => {
    expect(await answering(failure('MessageRejected', 400)).api.send(email, 'k')).toEqual({ ok: false, retry: false, error: 'The email service refused this (MessageRejected)' });
    expect(await answering(failure('TooManyRequestsException', 429)).api.send(email, 'k')).toMatchObject({ ok: false, retry: true });
    expect(await answering(failure('AccessDeniedException', 403)).api.send(email, 'k')).toMatchObject({ ok: false, retry: true });
  });
  it.each([['a 500', failure('InternalFailure', 500)], ['no answer', failure('AbortError')], ['a reply with no id', () => ({})]])('%s: not known, so it throws', (_, answer) =>
    expect(answering(answer).api.send(email, 'k')).rejects.toThrow());
});

it('forgets an address, and one it never knew is fine', async () => {
  const { api, send } = answering(() => ({}));
  await api.forget('emma@example.com');
  expect(send.mock.calls[0][0].input).toEqual({ EmailAddress: 'emma@example.com' });
  await expect(answering(failure('NotFoundException', 404)).api.forget('x@x.com')).resolves.toBeUndefined();
  await expect(answering(failure('InternalFailure', 500)).api.forget('x@x.com')).rejects.toThrow();
});

it('says whether it can send', async () => {
  await expect(answering(() => ({ SendingEnabled: true })).api.ping()).resolves.toBeUndefined();
  await expect(answering(() => ({ SendingEnabled: false })).api.ping()).rejects.toThrow('switched off');
});

it('needs a real address to send from', () => expect(() => sesApi({ ...env, EMAIL_FROM: 'bookings' })).toThrow('EMAIL_FROM is not an email address'));
