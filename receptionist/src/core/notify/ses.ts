/** Real emails, through Amazon SES in London. */
import { DeleteSuppressedDestinationCommand, GetAccountCommand, SESv2Client, SendEmailCommand } from '@aws-sdk/client-sesv2';
import { z } from 'zod';
import { need, type Env } from '../env';
import type { MessageSender } from './types';

const TIMEOUT_MS = 10_000;

/** Something wrong at our end, which may be put right before the last try. */
const OURS = ['MailFromDomainNotVerifiedException', 'SendingPausedException', 'LimitExceededException'];

/** A name for the "from" line that cannot be read as an address or a new line of the email. */
function fromLine(name: string, email: string): string {
  const clean = name.replace(/[\p{Cc}"\\<>]+/gu, ' ').replace(/\s+/g, ' ').replace(/ ,/g, ',').trim().slice(0, 100);
  if (/^[\x20-\x7e]*$/.test(clean)) return `"${clean}" <${email}>`;
  // Other letters have to be written in code, at most 75 characters at a time, never splitting a letter.
  const parts: string[] = [''];
  for (const c of clean) {
    if (Buffer.byteLength(parts[parts.length - 1] + c) > 45) parts.push('');
    parts[parts.length - 1] += c;
  }
  return `${parts.map((p) => `=?UTF-8?B?${Buffer.from(p).toString('base64')}?=`).join(' ')} <${email}>`;
}

type Failure = { name?: string; $metadata?: { httpStatusCode?: number } };

export type EmailApi = MessageSender & { forget(email: string): Promise<void>; ping(): Promise<void> };

export function sesApi(env: Env, client?: Pick<SESv2Client, 'send'>): EmailApi {
  const from = need(env, 'EMAIL_FROM'), configuration = need(env, 'SES_CONFIGURATION_SET');
  if (!z.string().email().safeParse(from).success) throw new Error('EMAIL_FROM is not an email address');
  const ses = (client ?? new SESv2Client({
    region: 'eu-west-2', credentials: { accessKeyId: need(env, 'SES_ACCESS_KEY_ID'), secretAccessKey: need(env, 'SES_SECRET_ACCESS_KEY') },
    maxAttempts: 1, // its own second try could send twice
  })) as SESv2Client;
  const limit = () => ({ abortSignal: AbortSignal.timeout(TIMEOUT_MS) });
  const utf8 = (Data: string) => ({ Data, Charset: 'UTF-8' });

  return {
    name: 'ses',
    async send(c) {
      let id;
      try {
        ({ MessageId: id } = await ses.send(new SendEmailCommand({
          FromEmailAddress: fromLine(c.fromName, from), Destination: { ToAddresses: [c.to] }, ...(c.replyTo ? { ReplyToAddresses: [c.replyTo] } : {}),
          ConfigurationSetName: configuration,
          Content: { Simple: { Subject: utf8(c.subject ?? ''), Body: { Text: utf8(c.text), ...(c.html ? { Html: utf8(c.html) } : {}) } } },
        }), limit()));
      } catch (e) {
        const { name = 'unknown', $metadata } = e as Failure, status = $metadata?.httpStatusCode ?? 0;
        if (status < 400 || status >= 500 || status === 408) throw e;
        return { ok: false, retry: [401, 403, 429].includes(status) || OURS.includes(name), error: `The email service refused this (${name})` };
      }
      if (!id) throw new Error('the email service gave no reference');
      return { ok: true, id };
    },
    /** Takes an address off Amazon's own list of ones that bounced. */
    async forget(email) {
      try { await ses.send(new DeleteSuppressedDestinationCommand({ EmailAddress: email }), limit()); } catch (e) {
        if ((e as Failure).name !== 'NotFoundException') throw e;
      }
    },
    async ping() {
      const { SendingEnabled } = await ses.send(new GetAccountCommand({}), limit());
      if (!SendingEnabled) throw new Error('sending is switched off at the email service');
    },
  };
}
