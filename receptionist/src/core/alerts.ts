/** Emails the founder about problems: once when one starts, then daily until it has gone. */
import { and, eq, isNull, lte, notInArray, or, sql } from 'drizzle-orm';
import type { Db } from '@/db/client';
import { alerts, users } from '@/db/schema';
import type { Problem } from './health';
import { emailBody } from './notify/format';
import type { MessageSender } from './notify/types';

const HOUR_MS = 3600_000, DAY_MS = 24 * HOUR_MS;

/** Returns how many problems the founder was told about. Throws if the email did not go. */
export async function tellFounder(db: Db, email: MessageSender, problems: Problem[], baseUrl: string, now: Date): Promise<number> {
  const ago = (ms: number) => new Date(now.getTime() - ms);
  // One that has gone is remembered for an hour after the last email, so one that comes and goes is not an email every few minutes.
  await db.delete(alerts).where(and(
    problems.length ? notInArray(alerts.key, problems.map((p) => p.key)) : undefined, or(isNull(alerts.lastSentAt), lte(alerts.lastSentAt, ago(HOUR_MS))),
  ));
  if (!problems.length) return 0;
  const founders = await db.select({ email: users.email }).from(users).where(eq(users.role, 'founder'));
  if (!founders.length) return 0;

  // Marked as told before sending, so of two runs at once only one sends.
  const due: Problem[] = [];
  for (const p of problems) {
    const [mine] = await db.insert(alerts).values({ ...p, firstAt: now, lastSentAt: now })
      .onConflictDoUpdate({ target: alerts.key, set: { text: p.text, lastSentAt: now }, setWhere: or(isNull(alerts.lastSentAt), lte(alerts.lastSentAt, ago(DAY_MS))) }).returning({ key: alerts.key });
    if (mine) due.push(p);
  }
  if (!due.length) return 0;
  const tryAgain = (lastSentAt: Date | null) => db.update(alerts).set({ lastSentAt }).where(sql`${alerts.key} in ${due.map((p) => p.key)}`);

  const subject = 'Something is wrong with your AI receptionist';
  const body = emailBody(subject, [{ list: due.map((p) => p.text) }, { link: { label: 'Open the System page', url: `${baseUrl.replace(/\/+$/, '')}/admin/system` } }]);
  let told = 0, unsure = false, failure: unknown;
  for (const f of founders) {
    try {
      const r = await email.send({ to: f.email, fromName: 'AI receptionist', sender: null, replyTo: null, subject, ...body }, `alert-${now.getTime()}`);
      if (r.ok) told++; else failure = new Error(`The alert was not sent: ${r.error}`);
    } catch (e) {
      failure = e;
      unsure = true;
    }
  }
  if (told) return due.length;
  await tryAgain(unsure ? ago(DAY_MS - HOUR_MS) : null); // one that may have arrived is not sent again every minute
  throw failure;
}
