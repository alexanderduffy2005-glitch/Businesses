// Sample data for local development and end-to-end tests. Everything here is made up.
// Usage: DATABASE_URL=pglite:.data/dev npx tsx scripts/seed.ts
import fs from 'node:fs';
import bcrypt from 'bcryptjs';
import { connect } from '../src/db/connect';
import {
  businesses, users, staff, services, staffServices, openingHours, staffHours, clients, bookings, calls, inboxItems,
} from '../src/db/schema';
import { localDate, localDateTime, addDays } from '../src/core/time';
import { localWeekday, localMidnight } from '../src/core/availability';
import { assertSeedAllowed } from '../src/db/seed-guard';

const weekday = (date: string) => localWeekday(localMidnight(localDateTime(date)));
/** The next working day (Mon–Sat) after `date`. */
function nextWorkingDay(date: string): string {
  let d = addDays(date, 1);
  while (weekday(d) === 6) d = addDays(d, 1);
  return d;
}
const at = (date: string, hhmm: string) => {
  const [h, m] = hhmm.split(':').map(Number);
  return localDateTime(date, h * 60 + m);
};

// Ofcom drama numbers: never real lines. Simulated calls (npm run sim-call) dial the first.
const DEMO_NUMBER = '+441632960001';
const OTHER_NUMBER = '+441632960002';

async function main() {
  assertSeedAllowed(process.env.DATABASE_URL, process.argv.slice(2));
  const db = await connect();
  const hash = (p: string) => bcrypt.hash(p, 10);

  const [biz] = await db.insert(businesses).values({
    name: 'Demo Salon', slug: 'demo-salon', stage: 'live', agentName: 'Sophie', phoneNumber: DEMO_NUMBER,
    notifyMobile: '+447700900001', notifyEmail: 'owner@example.com',
    callerQuestions: [{ id: 'allergies', label: 'Allergies', question: 'Do you have any allergies we should know about?', required: false, serviceIds: null }],
    faqs: [
      { question: 'Where are you?', answer: '12 High Street, Manchester, M1 1AA. Parking on Back Lane.' },
      { question: 'How can I pay?', answer: 'Card or cash.' },
    ],
  }).returning();
  const [other] = await db.insert(businesses).values({ name: 'Other Salon', slug: 'other-salon', stage: 'live', phoneNumber: OTHER_NUMBER }).returning();

  await db.insert(users).values([
    { email: 'founder@example.com', name: 'Founder', role: 'founder', passwordHash: await hash('founder-pass') },
    { email: 'owner@example.com', name: 'Olivia (owner)', role: 'owner', businessId: biz.id, passwordHash: await hash('owner-pass') },
    { email: 'other@example.com', name: 'Other owner', role: 'owner', businessId: other.id, passwordHash: await hash('other-pass') },
    { email: 'staff@example.com', name: 'Sam (staff)', role: 'staff', businessId: biz.id, passwordHash: await hash('staff-pass') },
  ]);

  const [sarah, james, priya] = await db.insert(staff).values([
    { businessId: biz.id, name: 'Sarah', sortOrder: 0, mobile: '+447700900002', email: 'sarah@example.com', sendJobSheets: true },
    { businessId: biz.id, name: 'James', sortOrder: 1 },
    { businessId: biz.id, name: 'Priya', sortOrder: 2 },
  ]).returning();
  const [cut, trim, nails] = await db.insert(services).values([
    { businessId: biz.id, name: 'Cut & colour', durationMinutes: 75, bufferMinutes: 15, priceText: '£85' },
    { businessId: biz.id, name: 'Beard trim', durationMinutes: 30, priceText: '£18' },
    { businessId: biz.id, name: 'Gel nails', durationMinutes: 60, priceText: '£35' },
  ]).returning();
  await db.insert(staffServices).values([
    { staffId: sarah.id, serviceId: cut.id }, { staffId: james.id, serviceId: trim.id },
    { staffId: james.id, serviceId: cut.id }, { staffId: priya.id, serviceId: nails.id },
  ]);
  const days = [0, 1, 2, 3, 4, 5];
  await db.insert(openingHours).values(days.map((weekday) => ({ businessId: biz.id, weekday, opens: '09:00', closes: '17:30' })));
  await db.insert(staffHours).values([sarah, james, priya].flatMap((m) => days.map((weekday) => ({ staffId: m.id, weekday, starts: '09:00', ends: '17:30' }))));

  const people = await db.insert(clients).values([
    { businessId: biz.id, name: 'Emma Clarke', phone: '+447700900123', email: 'emma@example.com' },
    { businessId: biz.id, name: 'Tom Hughes', phone: '+447700900456' },
    { businessId: biz.id, name: 'Grace Okafor', phone: '+447700900789', email: 'grace@example.com' },
    { businessId: biz.id, name: 'Daniel Price', phone: '+447700900321' },
    { businessId: biz.id, name: 'Sofia Rossi', phone: '+447700900654' },
  ]).returning();
  const [emma, tom, grace, daniel, sofia] = people;

  const today = localDate(new Date());
  const emmaDate = nextWorkingDay(today);
  const tomDate = nextWorkingDay(emmaDate);

  const [emmaCall] = await db.insert(calls).values({
    businessId: biz.id, clientId: emma.id, fromNumber: emma.phone, startedAt: at(today, '08:12'), durationSeconds: 192, outcome: 'booked',
    summary: 'Returning client. Wants to go a shade lighter than last time; mentioned a sensitive scalp. Prefers Sarah.',
    transcript: [
      { speaker: 'agent', text: 'Hi, thanks for calling Demo Salon, this is Sophie. Just so you know, calls are recorded. How can I help?' },
      { speaker: 'caller', text: "Hi, it's Emma Clarke. I'd like to book a cut and colour with Sarah please." },
      { speaker: 'agent', text: `Of course. Sarah has 9am free on ${emmaDate}. Would that work?` },
      { speaker: 'caller', text: "Perfect. Can we go a bit lighter this time? And I've got a sensitive scalp." },
      { speaker: 'agent', text: "I've noted both for Sarah. You're booked in, and I'll text you a confirmation." },
    ],
  }).returning();

  // Emma's history: four past visits.
  const past = ['-120', '-84', '-56', '-27'].map((n) => addDays(today, Number(n)));
  await db.insert(bookings).values(past.map((d) => ({
    businessId: biz.id, clientId: emma.id, serviceId: cut.id, staffId: sarah.id, startsAt: at(d, '10:00'), endsAt: at(d, '11:15'), source: 'owner' as const,
  })));

  const mk = (c: typeof emma, svc: typeof cut, m: typeof sarah, date: string, time: string, extra: Partial<typeof bookings.$inferInsert> = {}) => {
    const start = at(date, time);
    return { businessId: biz.id, clientId: c.id, serviceId: svc.id, staffId: m.id, startsAt: start, endsAt: new Date(start.getTime() + svc.durationMinutes * 60000), source: 'ai' as const, ...extra };
  };
  await db.insert(bookings).values([
    mk(emma, cut, sarah, emmaDate, '09:00', { callId: emmaCall.id, clientNotes: 'Sensitive scalp; wants a shade lighter' }),
    mk(grace, cut, james, emmaDate, '10:00', { source: 'owner' }),
    mk(daniel, trim, james, emmaDate, '13:30'),
    mk(sofia, nails, priya, emmaDate, '09:30'),
    mk(tom, trim, james, tomDate, '09:00'),
    mk(grace, nails, priya, tomDate, '14:00'),
    mk(daniel, cut, sarah, tomDate, '11:00', { source: 'owner' }),
    mk(sofia, cut, james, nextWorkingDay(tomDate), '10:00'),
    mk(emma, nails, priya, nextWorkingDay(tomDate), '15:00'),
    mk(tom, trim, james, nextWorkingDay(nextWorkingDay(tomDate)), '12:00'),
  ]);

  const [msgCall, leadCall] = await db.insert(calls).values([
    { businessId: biz.id, clientId: daniel.id, fromNumber: daniel.phone, startedAt: at(today, '07:40'), durationSeconds: 75, outcome: 'message', summary: 'Asked whether parking is free on Saturdays; wants a call back.' },
    { businessId: biz.id, clientId: null, fromNumber: '+447700900999', startedAt: at(addDays(today, -1), '18:05'), durationSeconds: 140, outcome: 'faq', summary: 'Asked about prices for gel nails. Told £35.' },
  ]).returning();
  await db.insert(inboxItems).values([
    { businessId: biz.id, kind: 'callback', body: 'Wants a call back about Saturday parking.', clientId: daniel.id, callId: msgCall.id },
    { businessId: biz.id, kind: 'message', body: 'Asked if we do bridal packages for 6 people in June.', callId: leadCall.id, data: { 'Party size': '6', Month: 'June' } },
  ]);

  // A booking in another business, to prove owners can't see it.
  const [os] = await db.insert(staff).values({ businessId: other.id, name: 'Alex' }).returning();
  const [osvc] = await db.insert(services).values({ businessId: other.id, name: 'Cut', durationMinutes: 30 }).returning();
  const [oc] = await db.insert(clients).values({ businessId: other.id, name: 'Private Person', phone: '+447700900000' }).returning();
  const [ob] = await db.insert(bookings).values({ businessId: other.id, clientId: oc.id, serviceId: osvc.id, staffId: os.id, startsAt: at(emmaDate, '09:00'), endsAt: at(emmaDate, '09:30'), source: 'owner' }).returning();

  const out = { slug: biz.slug, emmaDate, tomDate, otherSlug: other.slug, otherBookingId: ob.id, phoneNumber: DEMO_NUMBER, otherPhoneNumber: OTHER_NUMBER };
  if (process.env.SEED_OUT) fs.writeFileSync(process.env.SEED_OUT, JSON.stringify(out, null, 2));
  console.log('Seeded sample data:', out);
  process.exit(0);
}

main().catch((e) => { console.error(e); process.exit(1); });
