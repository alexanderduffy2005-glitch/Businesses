import { describe, it, expect, beforeEach } from 'vitest';
import { eq } from 'drizzle-orm';
import { createTestDb } from '@/test/db';
import { seedSalon, addBooking, addCall } from '@/test/fixtures';
import { bookings, businesses, callbacks, calls, clients, messages, services, staff, staffServices, type JobSheet, type Message } from '@/db/schema';
import type { Db } from '@/db/client';
import { render } from './render';
import type { Content, MessageKind } from './types';

const BASE = 'https://app.test';
const now = new Date('2027-01-04T08:00:00Z'); // Monday 08:00
const at = (s: string) => new Date(s);
const TUE10 = at('2027-01-05T10:00:00Z'), TUE12 = at('2027-01-05T12:00:00Z');
const sheet: JobSheet = {
  headline: 'Boiler leak, Emma Clarke, SW4 7QR', wants: 'Boiler dripping since <Sunday>.', todo: ['Bring a 15mm valve'],
  where: '1 Elm Road, London, sw4 7qr', when: 'Tue 5 Jan 10:00', details: [{ label: 'Boiler', value: 'Worcester' }],
  promised: ['You will ring when on the way'], urgency: 'normal', resolved: true,
};

let db: Db, s: Awaited<ReturnType<typeof seedSalon>>, n = 0;
beforeEach(async () => {
  db = await createTestDb();
  s = await seedSalon(db);
  await db.update(businesses).set({ phoneNumber: '+441632960001', notifyMobile: '+447700900001', notifyEmail: 'owner@example.com' }).where(eq(businesses.id, s.biz.id));
  await db.update(staff).set({ mobile: '+447700900002', email: 'sarah@example.com', sendJobSheets: true }).where(eq(staff.id, s.sarah.id));
  await db.update(staff).set({ mobile: '+447700900003', email: 'james@example.com', sendJobSheets: true }).where(eq(staff.id, s.james.id));
  await db.update(clients).set({ email: 'emma@example.com' }).where(eq(clients.id, s.emma.id));
  await db.insert(staffServices).values({ staffId: s.james.id, serviceId: s.cut.id });
});

async function queue(kind: MessageKind, over: Partial<typeof messages.$inferInsert> = {}): Promise<Message> {
  const audience = kind.split('.')[0] as Message['audience'];
  const [m] = await db.insert(messages).values({
    businessId: s.biz.id, key: `k${n++}`, groupKey: 'g', audience, channel: 'sms', kind, dueAt: now,
    data: { startsAt: TUE10.toISOString(), staffId: s.sarah.id }, ...(audience === 'staff' ? { staffId: s.sarah.id } : {}), ...over,
  }).returning();
  return m;
}
const run = async (m: Message, when = now) => {
  const r = await render(db, m, when, BASE);
  return 'skip' in r ? `SKIP ${r.skip}` : r.send.text;
};
const content = async (m: Message): Promise<Content> => {
  const r = await render(db, m, now, BASE);
  if ('skip' in r) throw new Error(r.skip);
  return r.send;
};
const makePrivate = () => db.update(businesses).set({ privateMessages: true }).where(eq(businesses.id, s.biz.id));
/** A call that booked Sarah in for Tuesday at 10. */
async function bookedCall(over: Partial<typeof bookings.$inferInsert> = {}, jobSheet: JobSheet = sheet) {
  const b = await addBooking(db, s, TUE10, over);
  const call = await addCall(db, s.biz.id, s.emma.id, { actions: [{ kind: 'booked', bookingId: b.id }], jobSheet, summaryStatus: 'done' });
  const link = `${BASE}/b/salon/calls/${call.id}`;
  const about = { callId: call.id, bookingId: b.id };
  return { b, call, link, about, staffAbout: { ...about, data: { bookings: [{ id: b.id, startsAt: TUE10.toISOString(), status: 'booked' }] } } };
}

describe('client texts', () => {
  it('say who they are from and which number to ring, because nobody can reply to a name', async () => {
    const b = await addBooking(db, s, TUE10), id = { bookingId: b.id };
    await db.update(businesses).set({ textSender: 'SalonLondon', phoneNumber: null, usualNumber: '+442079460000' });
    for (const kind of ['client.booked', 'client.moved', 'client.reminder'] as const) {
      expect(await content(await queue(kind, id))).toMatchObject({ sender: 'SalonLondon', text: expect.stringContaining('call 020 7946 0000') });
    }
    expect((await content(await queue('client.booked', { ...id, channel: 'email' }))).sender).toBeNull();
  });

  it('booked, moved, cancelled and reminder', async () => {
    const b = await addBooking(db, s, TUE10);
    const id = { bookingId: b.id };
    expect(await run(await queue('client.booked', id))).toBe("Salon salon: you're booked for Cut & colour, Tue 5 Jan 10:00 with Sarah. To change it, call 01632 960001.");
    expect(await run(await queue('client.moved', id))).toBe('Salon salon: your booking is now Tue 5 Jan 10:00 with Sarah. To change it, call 01632 960001.');
    expect(await run(await queue('client.reminder', id))).toBe('Salon salon: a reminder of your booking tomorrow, Tue 5 Jan 10:00 with Sarah. To change it, call 01632 960001.');
    expect(await run(await queue('client.cancelled', id))).toBe('SKIP The booking has changed since');
    await db.update(bookings).set({ status: 'cancelled' }).where(eq(bookings.id, b.id));
    expect(await run(await queue('client.cancelled', id))).toBe('Salon salon: your booking on Tue 5 Jan 10:00 is cancelled. To book again, call 01632 960001.');
    expect(await run(await queue('client.booked', id))).toBe('SKIP The booking has changed since');
  });

  it('says to get in touch when the business has no phone line yet', async () => {
    await db.update(businesses).set({ phoneNumber: null }).where(eq(businesses.id, s.biz.id));
    const b = await addBooking(db, s, TUE10);
    expect(await run(await queue('client.booked', { bookingId: b.id }))).toMatch(/To change it, please contact us\.$/);
    await db.update(bookings).set({ status: 'cancelled' }).where(eq(bookings.id, b.id));
    expect(await run(await queue('client.cancelled', { bookingId: b.id }))).toMatch(/To book again, please contact us\.$/);
  });

  it('a very long name never pushes out the time or the phone number', async () => {
    await db.update(businesses).set({ name: 'Business '.repeat(13) }).where(eq(businesses.id, s.biz.id));
    await db.update(services).set({ name: 'Treatment '.repeat(12) }).where(eq(services.id, s.cut.id));
    const b = await addBooking(db, s, TUE10);
    const t = await run(await queue('client.booked', { bookingId: b.id }));
    expect(t.length).toBeLessThanOrEqual(306);
    expect(t).toContain('Tue 5 Jan 10:00 with Sarah');
    expect(t).toContain('01632 960001');
  });

  it('a booking moved by hand while messages wait: old ones are dropped, the new time goes out', async () => {
    const c = await bookedCall();
    const id = { bookingId: c.b.id };
    const old = [await queue('client.booked', id), await queue('client.reminder', id), await queue('staff.sheet', c.staffAbout), await queue('staff.booked', id)];
    await db.update(bookings).set({ startsAt: TUE12 }).where(eq(bookings.id, c.b.id));
    for (const m of old) expect(await run(m)).toBe('SKIP The booking has changed since');
    const moved = { ...id, data: { startsAt: TUE12.toISOString(), staffId: s.sarah.id } };
    expect(await run(await queue('client.moved', moved))).toContain('is now Tue 5 Jan 12:00 with Sarah');
    // Moved back again: the message about 12:00 is now wrong too.
    await db.update(bookings).set({ startsAt: TUE10 }).where(eq(bookings.id, c.b.id));
    expect(await run(await queue('client.moved', moved))).toBe('SKIP The booking has changed since');
    expect(await run(await queue('client.moved', id))).toContain('is now Tue 5 Jan 10:00');
  });

  it('says nothing about a booking in the past, or a reminder left too late', async () => {
    const b = await addBooking(db, s, TUE10);
    const id = { bookingId: b.id };
    expect(await run(await queue('client.booked', id), at('2027-01-05T10:00:00Z'))).toBe('SKIP The booking time has passed');
    const due = at('2027-01-04T10:00:00Z');
    expect(await run(await queue('client.reminder', { ...id, dueAt: due }), at('2027-01-04T19:59:00Z'))).toContain('tomorrow');
    expect(await run(await queue('client.reminder', { ...id, dueAt: due }), at('2027-01-04T20:00:00Z'))).toBe('SKIP Too late for a reminder');
    await db.update(bookings).set({ status: 'cancelled' }).where(eq(bookings.id, b.id));
    expect(await run(await queue('client.cancelled', id), at('2027-01-05T10:00:00Z'))).toBe('SKIP The booking time has passed');
  });

  it('skips numbers and addresses that cannot work, and says why', async () => {
    const b = await addBooking(db, s, TUE10);
    const id = { bookingId: b.id };
    await db.update(clients).set({ phone: '+441632960555', email: 'jane at gmail' }).where(eq(clients.id, s.emma.id));
    expect(await run(await queue('client.booked', id))).toBe('SKIP No mobile number');
    expect(await run(await queue('client.booked', { ...id, channel: 'email' }))).toBe("SKIP The email address doesn't look right");
    await db.update(clients).set({ email: null }).where(eq(clients.id, s.emma.id));
    expect(await run(await queue('client.booked', { ...id, channel: 'email' }))).toBe('SKIP No email address');
    expect(await run(await queue('client.booked', { bookingId: null }))).toBe('SKIP No longer exists');
  });
});

describe('client emails', () => {
  it('come from the business, with the same facts', async () => {
    const b = await addBooking(db, s, TUE10);
    const c = await content(await queue('client.booked', { bookingId: b.id, channel: 'email' }));
    expect(c).toMatchObject({ to: 'emma@example.com', fromName: 'Salon salon', replyTo: 'owner@example.com',
      subject: "Salon salon: you're booked for Cut & colour, Tue 5 Jan 10:00 with Sarah" });
    expect(c.text).toContain('To change it, call 01632 960001.');
    expect(c.html).toContain('Cut &amp; colour');
  });
});

describe('staff messages', () => {
  it('booked, moved, cancelled and gone', async () => {
    await db.update(clients).set({ address: '1 Elm Road, sw47qr' }).where(eq(clients.id, s.emma.id));
    const b = await addBooking(db, s, TUE10);
    const id = { bookingId: b.id };
    expect(await run(await queue('staff.booked', id))).toBe('New booking: Emma Clarke, Cut & colour, Tue 5 Jan 10:00, SW4 7QR. 07700 900123');
    expect(await run(await queue('staff.moved', id))).toBe('Moved: Emma Clarke, Cut & colour, now Tue 5 Jan 10:00, SW4 7QR.');
    // Moved to Sarah from someone else: to her it is a new booking.
    expect(await run(await queue('staff.moved', { ...id, data: { startsAt: TUE10.toISOString(), staffId: s.sarah.id, previousStaffId: s.james.id } })))
      .toBe('New booking: Emma Clarke, Cut & colour, Tue 5 Jan 10:00, SW4 7QR. 07700 900123');
    const gone = { ...id, staffId: s.james.id, data: { startsAt: TUE10.toISOString(), staffId: s.sarah.id, previousStartsAt: TUE12.toISOString(), previousStaffId: s.james.id } };
    expect(await run(await queue('staff.gone', gone))).toBe('No longer yours: Emma Clarke, Tue 5 Jan 12:00.');
    expect(await run(await queue('staff.gone', { ...gone, staffId: s.sarah.id }))).toBe('SKIP The booking has changed since');
    await db.update(bookings).set({ status: 'cancelled' }).where(eq(bookings.id, b.id));
    expect(await run(await queue('staff.cancelled', id))).toBe('Cancelled: Emma Clarke, Cut & colour, Tue 5 Jan 10:00.');
  });

  it('the job sheet: a short text, and the whole sheet by email without a link', async () => {
    const c = await bookedCall();
    expect(await run(await queue('staff.sheet', c.staffAbout))).toBe('New booking: Emma Clarke, Cut & colour, Tue 5 Jan 10:00, SW4 7QR. 07700 900123');
    const e = await content(await queue('staff.sheet', { ...c.staffAbout, channel: 'email' }));
    expect(e.to).toBe('sarah@example.com');
    for (const t of ['Boiler dripping since <Sunday>.', 'Bring a 15mm valve', 'Boiler: Worcester', 'You will ring when on the way', '07700 900123']) expect(e.text).toContain(t);
    expect(e.html).toContain('since &lt;Sunday&gt;');
    expect(e.text + e.html).not.toContain(BASE);
  });

  it('says what the call did to the booking', async () => {
    const c = await bookedCall();
    await db.update(calls).set({ actions: [{ kind: 'rescheduled', bookingId: c.b.id }] }).where(eq(calls.id, c.call.id));
    expect(await run(await queue('staff.sheet', c.staffAbout))).toMatch(/^Moved: Emma Clarke/);
  });

  it('never shows one person another person’s job', async () => {
    const sarahs = await addBooking(db, s, TUE10);
    const [tom] = await db.insert(clients).values({ businessId: s.biz.id, name: 'Tom Secret', phone: '+447700900456' }).returning();
    const james = await addBooking(db, s, TUE12, { staffId: s.james.id, serviceId: s.trim.id, clientId: tom.id });
    const call = await addCall(db, s.biz.id, s.emma.id, {
      actions: [{ kind: 'booked', bookingId: sarahs.id }, { kind: 'booked', bookingId: james.id }],
      jobSheet: { ...sheet, wants: 'A cut for Emma, and a beard trim for Tom Secret at 12:00.' },
    });
    const e = await content(await queue('staff.sheet', { callId: call.id, bookingId: sarahs.id, channel: 'email',
      data: { bookings: [{ id: sarahs.id, startsAt: TUE10.toISOString(), status: 'booked' }] } }));
    expect(e.text).toContain('Emma Clarke');
    expect(e.text + e.html).not.toMatch(/Tom Secret|Beard trim|12:00/);
  });

  it('stops when the switch goes off or the person leaves', async () => {
    const b = await addBooking(db, s, TUE10);
    const m = await queue('staff.booked', { bookingId: b.id });
    await db.update(staff).set({ sendJobSheets: false }).where(eq(staff.id, s.sarah.id));
    expect(await run(m)).toBe('SKIP Switched off');
    await db.update(staff).set({ sendJobSheets: true, active: false }).where(eq(staff.id, s.sarah.id));
    expect(await run(m)).toBe('SKIP Switched off');
    await db.update(staff).set({ active: true, mobile: null }).where(eq(staff.id, s.sarah.id));
    expect(await run(m)).toBe('SKIP No mobile number');
  });
});

describe('owner messages', () => {
  it('a booking: one line and a link, as the booking stands now', async () => {
    const c = await bookedCall();
    const m = await queue('owner.call', c.about);
    expect(await run(m)).toBe(`Booked: Emma Clarke, Cut & colour, Tue 5 Jan 10:00 with Sarah, SW4 7QR. ${c.link}`);
    await db.update(bookings).set({ startsAt: TUE12, staffId: s.james.id }).where(eq(bookings.id, c.b.id));
    expect(await run(m)).toBe(`Booked: Emma Clarke, Cut & colour, Tue 5 Jan 12:00 with James, SW4 7QR. ${c.link}`);
    await db.update(bookings).set({ status: 'cancelled' }).where(eq(bookings.id, c.b.id));
    expect(await run(m)).toMatch(/^Booked, since cancelled: Emma Clarke/);
  });

  it('anything else: what kind of call, the headline and a link', async () => {
    const call = await addCall(db, s.biz.id, null, { outcome: 'lead', actions: [], jobSheet: { ...sheet, headline: 'Bridal hair for five, June.' } });
    expect(await run(await queue('owner.call', { callId: call.id }))).toBe(`Lead: Bridal hair for five, June. ${BASE}/b/salon/calls/${call.id}`);
  });

  it('a hang-up says they will be rung back; a call-back says it is one', async () => {
    const call = await addCall(db, s.biz.id, null, { outcome: 'abandoned', jobSheet: { ...sheet, headline: 'Wanted a colour tomorrow', resolved: false } });
    const m = await queue('owner.call', { callId: call.id });
    await db.insert(callbacks).values({ businessId: s.biz.id, callId: call.id, phone: '+447700900123', dueAt: now });
    expect(await run(m)).toBe(`Hung up: Wanted a colour tomorrow. We'll ring them back. ${BASE}/b/salon/calls/${call.id}`);
    await db.update(callbacks).set({ status: 'cancelled' });
    expect(await run(m)).not.toContain('ring them back');
    const back = await addCall(db, s.biz.id, null, { outcome: 'no_answer', direction: 'outbound', jobSheet: { ...sheet, headline: 'No reply' } });
    expect(await run(await queue('owner.call', { callId: back.id }))).toMatch(/^Call-back - No answer: No reply\. /);
  });

  it('the email has the whole job sheet and a link', async () => {
    const c = await bookedCall();
    const e = await content(await queue('owner.call', { ...c.about, channel: 'email' }));
    expect(e).toMatchObject({ to: 'owner@example.com', subject: 'Booked: Emma Clarke, Cut & colour, Tue 5 Jan 10:00 with Sarah, SW4 7QR' });
    for (const t of ['Boiler leak, Emma Clarke', 'WHAT THEY WANT', 'TO DO', 'WHERE', 'WE TOLD THEM', 'Boiler: Worcester', 'emma@example.com', c.link]) expect(e.text).toContain(t);
  });

  it('works for a job sheet from before call-backs existed, and for none at all', async () => {
    const old = { ...sheet };
    delete old.resolved;
    const c = await bookedCall({}, old);
    expect(await run(await queue('owner.call', c.about))).toContain('Booked:');
    const bare = await addCall(db, s.biz.id, null, { outcome: 'faq', jobSheet: null, fromNumber: 'withheld' });
    expect(await run(await queue('owner.call', { callId: bare.id }))).toBe(`Question answered: withheld number. ${BASE}/b/salon/calls/${bare.id}`);
  });

  it('stops when switched off', async () => {
    const c = await bookedCall();
    const sms = await queue('owner.call', c.about), email = await queue('owner.call', { ...c.about, channel: 'email' });
    await db.update(businesses).set({ notificationPrefs: { sms: false, email: true, weeklyReport: true }, notifyEmail: null }).where(eq(businesses.id, s.biz.id));
    expect(await run(sms)).toBe('SKIP Switched off');
    expect(await run(email)).toBe('SKIP No email address');
  });

  it('a subject is one line, whatever the caller said', async () => {
    await db.update(clients).set({ name: 'Jane\r\nBcc: x@y.z <b>J</b>' }).where(eq(clients.id, s.emma.id));
    const c = await bookedCall();
    const e = await content(await queue('owner.call', { ...c.about, channel: 'email' }));
    expect(e.subject).not.toMatch(/[\r\n]/);
    expect(e.html).toContain('&lt;b&gt;J&lt;/b&gt;');
    expect(e.html).not.toContain('<b>J</b>');
  });
});

describe('private businesses', () => {
  it('no message of any kind has the service, answers, notes or job sheet', async () => {
    await makePrivate();
    await db.update(services).set({ name: 'Sexual health screening' }).where(eq(services.id, s.cut.id));
    await db.update(clients).set({ address: '9 Secret Street, SW4 7QR' }).where(eq(clients.id, s.emma.id));
    const secret: JobSheet = { headline: 'Screening for HEADLINE', wants: 'WANTS a check', todo: ['TODO item'], where: 'WHERE', when: 'WHEN',
      details: [{ label: 'Reason', value: 'lump' }], promised: ['PROMISED'], urgency: 'normal', resolved: true };
    const c = await bookedCall({ clientNotes: 'NOTES lump', callerAnswers: { Reason: 'lump' } }, secret);
    const other = await addCall(db, s.biz.id, s.emma.id, { outcome: 'message', jobSheet: secret, summary: secret.headline });
    const id = { bookingId: c.b.id };
    const gone = { ...id, staffId: s.james.id, data: { startsAt: TUE10.toISOString(), staffId: s.sarah.id, previousStartsAt: TUE12.toISOString(), previousStaffId: s.james.id } };
    const out: string[] = [];
    const add = async (kind: MessageKind, over: Partial<typeof messages.$inferInsert>) => {
      for (const channel of ['sms', 'email'] as const) {
        const m = await content(await queue(kind, { ...over, channel }));
        out.push([m.subject, m.text, m.html].join('\n'));
        expect(m.text).toMatch(/Emma Clarke|you're booked|your booking/);
      }
    };
    await add('client.booked', id); await add('client.moved', id); await add('client.reminder', id);
    await add('staff.booked', id); await add('staff.moved', id); await add('staff.gone', gone); await add('staff.sheet', c.staffAbout);
    await add('owner.call', c.about); await add('owner.call', { callId: other.id });
    await db.update(bookings).set({ status: 'cancelled' }).where(eq(bookings.id, c.b.id));
    await add('client.cancelled', id); await add('staff.cancelled', id);
    expect(out).toHaveLength(22);
    expect(out.join('\n')).not.toMatch(/Sexual|screening|lump|HEADLINE|WANTS|TODO|WHERE|WHEN|PROMISED|NOTES|Secret Street|Reason/);
  });

  it('the owner still learns who, when and what kind of call, with a link', async () => {
    await makePrivate();
    const c = await bookedCall();
    expect(await run(await queue('owner.call', c.about))).toBe(`Booked: Emma Clarke, Tue 5 Jan 10:00 with Sarah. ${c.link}`);
    const anon = await addCall(db, s.biz.id, null, { outcome: 'message', jobSheet: sheet, fromNumber: '+447700900999' });
    expect(await run(await queue('owner.call', { callId: anon.id }))).toBe(`Message: 07700 900999. ${BASE}/b/salon/calls/${anon.id}`);
    expect(await run(await queue('client.booked', { bookingId: c.b.id }))).toBe("Salon salon: you're booked for Tue 5 Jan 10:00 with Sarah. To change it, call 01632 960001.");
  });
});

describe('changes made between the call and its job sheet', () => {
  it('a booking cancelled before staff heard of it is not announced as new', async () => {
    const { b, staffAbout } = await bookedCall();
    await db.update(bookings).set({ status: 'cancelled' }).where(eq(bookings.id, b.id));
    const data = { bookings: [{ id: b.id, startsAt: TUE10.toISOString(), status: 'cancelled' }] };
    expect(await run(await queue('staff.sheet', { ...staffAbout, data }))).toBe('SKIP The booking has changed since');
  });

  it('a booking the call itself cancelled still says so', async () => {
    const b = await addBooking(db, s, TUE10, { status: 'cancelled' });
    const call = await addCall(db, s.biz.id, s.emma.id, { actions: [{ kind: 'cancelled', bookingId: b.id }], jobSheet: sheet, summaryStatus: 'done' });
    const data = { bookings: [{ id: b.id, startsAt: TUE10.toISOString(), status: 'cancelled' }] };
    expect(await run(await queue('staff.sheet', { callId: call.id, bookingId: b.id, data }))).toContain('Cancelled: Emma Clarke');
  });

  it('a booking moved to someone by phone is new to them', async () => {
    const b = await addBooking(db, s, TUE10);
    const call = await addCall(db, s.biz.id, s.emma.id, { actions: [{ kind: 'rescheduled', bookingId: b.id }], jobSheet: sheet, summaryStatus: 'done' });
    const about = (newToThem: boolean) => ({ callId: call.id, bookingId: b.id, data: { bookings: [{ id: b.id, startsAt: TUE10.toISOString(), status: 'booked', newToThem }] } });
    expect(await run(await queue('staff.sheet', about(true)))).toMatch(/^New booking: Emma Clarke, Cut & colour, Tue 5 Jan 10:00.*07700 900123$/);
    expect(await run(await queue('staff.sheet', about(false)))).toMatch(/^Moved: Emma Clarke, Cut & colour, now Tue 5 Jan 10:00/);
  });
});
