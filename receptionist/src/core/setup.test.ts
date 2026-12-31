import { describe, it, expect } from 'vitest';
import { eq } from 'drizzle-orm';
import bcrypt from 'bcryptjs';
import { createTestDb } from '@/test/db';
import { seedSalon } from '@/test/fixtures';
import { businesses, services, staffHours, staffServices, users, openingHours } from '@/db/schema';
import {
  createBusiness, upsertService, upsertStaff, setOpeningHours, addClosure, removeClosure, setFaqs, createUser, updateBusiness, setPhonePaused,
} from './setup';
import { ForbiddenError, NotFoundError } from './errors';
import { ValidationError } from './setup';
import type { SessionUser } from './access';

const founder: SessionUser = { id: 'f', role: 'founder', businessId: null };
const ownerOf = (businessId: string): SessionUser => ({ id: 'o', role: 'owner', businessId });
const staffOf = (businessId: string): SessionUser => ({ id: 's', role: 'staff', businessId });

describe('setup', () => {
  it('owner cannot edit a locked service but can edit an unlocked one', async () => {
    const db = await createTestDb();
    const s = await seedSalon(db);
    await db.update(services).set({ locked: true }).where(eq(services.id, s.cut.id));
    await expect(upsertService(db, ownerOf(s.biz.id), s.biz.id, { id: s.cut.id, name: 'Cheap cut', durationMinutes: 60, bufferMinutes: 0, priceText: '£1' }))
      .rejects.toBeInstanceOf(ForbiddenError);
    const t = await upsertService(db, ownerOf(s.biz.id), s.biz.id, { id: s.trim.id, name: 'Beard trim', durationMinutes: 30, bufferMinutes: 5, priceText: '£20' });
    expect(t.priceText).toBe('£20');
    await expect(upsertService(db, ownerOf(s.biz.id), s.biz.id, { name: 'New', durationMinutes: 30, bufferMinutes: 0, priceText: '', locked: true }))
      .rejects.toBeInstanceOf(ForbiddenError);
  });

  it('rejects opening hours that close before they open', async () => {
    const db = await createTestDb();
    const s = await seedSalon(db);
    await expect(setOpeningHours(db, founder, s.biz.id, [{ weekday: 0, opens: '17:00', closes: '09:00' }])).rejects.toThrow(/close after/i);
    await setOpeningHours(db, founder, s.biz.id, [{ weekday: 0, opens: '10:00', closes: '16:00' }]);
    expect(await db.select().from(openingHours).where(eq(openingHours.businessId, s.biz.id))).toHaveLength(1);
  });

  it('creates unique slugs for two businesses with the same name', async () => {
    const db = await createTestDb();
    const a = await createBusiness(db, founder, { name: "Sam's Barbers" });
    const b = await createBusiness(db, founder, { name: "Sam's Barbers" });
    expect(a.slug).toBe('sams-barbers');
    expect(b.slug).toBe('sams-barbers-2');
  });

  it('only the founder creates businesses and users', async () => {
    const db = await createTestDb();
    const s = await seedSalon(db);
    await expect(createBusiness(db, ownerOf(s.biz.id), { name: 'X' })).rejects.toBeInstanceOf(ForbiddenError);
    const u = await createUser(db, founder, { email: 'Owner@Example.com', name: 'Olu', role: 'owner', businessId: s.biz.id, password: 'long-enough' });
    expect(u.email).toBe('owner@example.com');
    const [row] = await db.select().from(users).where(eq(users.id, u.id));
    expect(await bcrypt.compare('long-enough', row.passwordHash)).toBe(true);
  });

  it('staff users cannot change settings; other businesses are not found', async () => {
    const db = await createTestDb();
    const a = await seedSalon(db, 'a');
    const b = await seedSalon(db, 'b');
    await expect(setFaqs(db, staffOf(a.biz.id), a.biz.id, [])).rejects.toBeInstanceOf(ForbiddenError);
    await expect(setFaqs(db, ownerOf(a.biz.id), b.biz.id, [])).rejects.toBeInstanceOf(NotFoundError);
  });

  it('upsertStaff replaces services and hours', async () => {
    const db = await createTestDb();
    const s = await seedSalon(db);
    await upsertStaff(db, founder, s.biz.id, { id: s.sarah.id, name: 'Sarah K', serviceIds: [s.trim.id], hours: [{ weekday: 2, starts: '10:00', ends: '14:00' }] });
    expect((await db.select().from(staffServices).where(eq(staffServices.staffId, s.sarah.id))).map((x) => x.serviceId)).toEqual([s.trim.id]);
    expect(await db.select().from(staffHours).where(eq(staffHours.staffId, s.sarah.id))).toHaveLength(1);
  });

  it('closures can be added and removed; owners may only change notification preferences', async () => {
    const db = await createTestDb();
    const s = await seedSalon(db);
    const c = await addClosure(db, ownerOf(s.biz.id), s.biz.id, { staffId: null, startsAt: new Date('2027-12-25T00:00:00Z'), endsAt: new Date('2027-12-27T00:00:00Z'), reason: 'Christmas' });
    await removeClosure(db, ownerOf(s.biz.id), s.biz.id, c.id);
    await expect(updateBusiness(db, ownerOf(s.biz.id), s.biz.id, { minNoticeMinutes: 0 })).rejects.toBeInstanceOf(ForbiddenError);
    const u = await updateBusiness(db, ownerOf(s.biz.id), s.biz.id, { notificationPrefs: { sms: false, email: true, weeklyReport: true } });
    expect(u.notificationPrefs.sms).toBe(false);
  });

  describe('phone settings', () => {
    it('stores the phone number in +44 format', async () => {
      const db = await createTestDb();
      const s = await seedSalon(db);
      const b = await updateBusiness(db, founder, s.biz.id, { phoneNumber: '01632 960001' });
      expect(b.phoneNumber).toBe('+441632960001');
      expect((await updateBusiness(db, founder, s.biz.id, { usualNumber: '020 7946 0000' })).usualNumber).toBe('+442079460000');
      expect((await updateBusiness(db, founder, s.biz.id, { usualNumber: null })).usualNumber).toBeNull();
      expect((await updateBusiness(db, founder, s.biz.id, { textSender: 'Salon1' })).textSender).toBe('Salon1');
      for (const textSender of ['ab', '123456', 'Salon One', 'TwelveLetter', 'Café']) await expect(updateBusiness(db, founder, s.biz.id, { textSender })).rejects.toThrow('3 to 11 letters or numbers');
      await expect(updateBusiness(db, founder, s.biz.id, { usualNumber: '12' })).rejects.toThrow('Their usual number is not a valid UK number');
    });

    it('refuses a number another business already uses', async () => {
      const db = await createTestDb();
      const a = await seedSalon(db, 'a');
      const b = await seedSalon(db, 'b');
      await updateBusiness(db, founder, a.biz.id, { phoneNumber: '+441632960001' });
      await expect(updateBusiness(db, founder, b.biz.id, { phoneNumber: '01632960001' }))
        .rejects.toThrow(new ValidationError('That number is already used by another business'));
    });

    it('refuses a number that is not a UK number', async () => {
      const db = await createTestDb();
      const s = await seedSalon(db);
      await expect(updateBusiness(db, founder, s.biz.id, { phoneNumber: 'abc' }))
        .rejects.toThrow(new ValidationError('Phone number is not a valid UK number'));
    });

    it('saves caller questions but refuses services from another business', async () => {
      const db = await createTestDb();
      const s = await seedSalon(db, 'a');
      const other = await seedSalon(db, 'b');
      const q = { id: 'q1', label: 'Postcode', question: 'What is your postcode?', required: true, serviceIds: [s.cut.id] };
      const b = await updateBusiness(db, founder, s.biz.id, { callerQuestions: [q], voiceId: 'v-1' });
      expect(b.callerQuestions).toEqual([q]);
      expect(b.voiceId).toBe('v-1');
      await expect(updateBusiness(db, founder, s.biz.id, { callerQuestions: [{ ...q, serviceIds: [other.cut.id] }] }))
        .rejects.toBeInstanceOf(ValidationError);
    });

    it('an owner cannot change caller questions', async () => {
      const db = await createTestDb();
      const s = await seedSalon(db);
      await expect(updateBusiness(db, ownerOf(s.biz.id), s.biz.id, { callerQuestions: [] })).rejects.toBeInstanceOf(ForbiddenError);
    });
  });

  describe('where notifications go', () => {
    it('an owner sets their mobile, email and call-back switch, but not privacy', async () => {
      const db = await createTestDb();
      const s = await seedSalon(db);
      const owner = ownerOf(s.biz.id);
      const b = await updateBusiness(db, owner, s.biz.id, { notifyMobile: '07700 900123', notifyEmail: ' Jo@Example.com ', callBackHangUps: false });
      expect(b).toMatchObject({ notifyMobile: '+447700900123', notifyEmail: 'jo@example.com', callBackHangUps: false });
      await expect(updateBusiness(db, owner, s.biz.id, { notifyMobile: '01632 960001' }))
        .rejects.toThrow(new ValidationError('Enter a UK mobile number, starting 07'));
      await expect(updateBusiness(db, owner, s.biz.id, { notifyEmail: 'jo at example' })).rejects.toThrow(new ValidationError('Enter a valid email'));
      await expect(updateBusiness(db, owner, s.biz.id, { privateMessages: true })).rejects.toBeInstanceOf(ForbiddenError);
      expect((await updateBusiness(db, founder, s.biz.id, { privateMessages: true })).privateMessages).toBe(true);
      expect((await updateBusiness(db, owner, s.biz.id, { notifyMobile: null })).notifyMobile).toBeNull();
    });

    it('a staff member needs a mobile or email before they can get job sheets', async () => {
      const db = await createTestDb();
      const s = await seedSalon(db);
      const base = { id: s.sarah.id, name: 'Sarah', serviceIds: [s.cut.id], hours: [] };
      const say = new ValidationError('Add a mobile or email so job sheets can be sent');
      await expect(upsertStaff(db, founder, s.biz.id, { ...base, sendJobSheets: true })).rejects.toThrow(say);
      const row = await upsertStaff(db, founder, s.biz.id, { ...base, mobile: '07700 900222', email: null, sendJobSheets: true });
      expect(row).toMatchObject({ mobile: '+447700900222', email: null, sendJobSheets: true });
      expect(await upsertStaff(db, founder, s.biz.id, { ...base, name: 'Sarah B' }))
        .toMatchObject({ name: 'Sarah B', mobile: '+447700900222', sendJobSheets: true });
      await expect(upsertStaff(db, founder, s.biz.id, { ...base, mobile: null })).rejects.toThrow(say);
      await expect(upsertStaff(db, founder, s.biz.id, { ...base, id: undefined, name: 'New', sendJobSheets: true })).rejects.toThrow(say);
      await expect(upsertStaff(db, founder, s.biz.id, { ...base, mobile: '123' })).rejects.toThrow(/UK mobile/);
    });
  });
});

describe('data protection settings', () => {
  it('an owner may change how long recordings are kept, within limits, but not the go-live list', async () => {
    const db = await createTestDb();
    const { biz } = await seedSalon(db);
    const owner = ownerOf(biz.id);
    for (const recordingDays of [30, 365]) expect((await updateBusiness(db, owner, biz.id, { recordingDays })).recordingDays).toBe(recordingDays);
    for (const recordingDays of [29, 366]) await expect(updateBusiness(db, owner, biz.id, { recordingDays })).rejects.toThrow('Keep recordings for 30 to 365 days');
    expect((await updateBusiness(db, owner, biz.id, { privacyContact: ' hello@salon.test ' })).privacyContact).toBe('hello@salon.test');
    expect((await updateBusiness(db, owner, biz.id, { privacyContact: ' ' })).privacyContact).toBeNull();
    await expect(updateBusiness(db, owner, biz.id, { handlesHealth: true })).rejects.toBeInstanceOf(ForbiddenError);
    await expect(updateBusiness(db, owner, biz.id, { agreementSignedOn: '2027-01-04' })).rejects.toBeInstanceOf(ForbiddenError);
    expect(await updateBusiness(db, founder, biz.id, { handlesHealth: true, agreementSignedOn: '2027-01-04', dpiaDoneOn: null }))
      .toMatchObject({ handlesHealth: true, agreementSignedOn: '2027-01-04', dpiaDoneOn: null });
    await expect(updateBusiness(db, founder, biz.id, { privacyLinkedOn: '2027-02-30' })).rejects.toThrow('Enter a real date');
  });
});

it('only the founder can pause the phone line, and pausing twice keeps the first time', async () => {
  const db = await createTestDb();
  const { biz } = await seedSalon(db);
  const first = new Date('2027-01-04T10:00:00Z');
  await expect(setPhonePaused(db, ownerOf(biz.id), biz.id, true, first)).rejects.toBeInstanceOf(ForbiddenError);
  await setPhonePaused(db, founder, biz.id, true, first);
  await setPhonePaused(db, founder, biz.id, true, new Date('2027-01-05T10:00:00Z'));
  expect((await db.select().from(businesses))[0].phonePausedAt).toEqual(first);
  await setPhonePaused(db, founder, biz.id, false, first);
  expect((await db.select().from(businesses))[0].phonePausedAt).toBeNull();
});
