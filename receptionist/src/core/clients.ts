import { and, eq, ne, or, ilike, desc } from 'drizzle-orm';
import type { Db } from '@/db/client';
import { clients, bookings, calls, services, staff, type Client } from '@/db/schema';
import { normaliseUkPhone } from './phone';
import { z } from 'zod';
import { NotFoundError } from './errors';
import { ValidationError } from './setup';

/** The phone number and name of the one client who stands in for everyone deleted from a business. */
export const DELETED = 'deleted', DELETED_NAME = 'Deleted client';

export type ClientInput = {
  phone: string; name: string; email?: string | null; address?: string | null; notes?: string | null;
  /** The person giving these details did not ring from this number, so they may not be this client. */
  unverified?: boolean;
};

export class InvalidPhoneError extends Error {
  constructor() { super('That phone number is not valid'); this.name = 'InvalidPhoneError'; }
}

const isEmail = (v: string | null) => z.string().email().safeParse(v?.trim()).success;
const blank = (v: string | null | undefined) => !v || !v.trim();

/** Match a caller by phone; fill empty fields on an existing client but never overwrite name, email or address. */
export async function findOrCreateClient(db: Db, businessId: string, input: ClientInput): Promise<Client> {
  const phone = normaliseUkPhone(input.phone);
  if (!phone) throw new InvalidPhoneError();
  const clean = (v?: string | null) => (blank(v) ? null : v!.trim());
  const [existing] = await db.select().from(clients).where(and(eq(clients.businessId, businessId), eq(clients.phone, phone)));
  if (!existing) {
    const [created] = await db.insert(clients).values({
      businessId, phone, name: input.name.trim() || 'Unknown caller',
      email: clean(input.email), address: clean(input.address), notes: clean(input.notes),
    }).onConflictDoNothing().returning();
    if (created) return created;
    return findOrCreateClient(db, businessId, input); // lost a race with another insert
  }
  const patch: Partial<Client> = {};
  if (blank(existing.name) || existing.name === 'Unknown caller') if (!blank(input.name)) patch.name = input.name.trim();
  // Reminders go to this address, so only the client may add it, and one that cannot work gives way to one that can.
  const canSetEmail = blank(existing.email) || (!isEmail(existing.email) && isEmail(clean(input.email)));
  if (!input.unverified && canSetEmail && !blank(input.email)) patch.email = clean(input.email);
  if (blank(existing.address) && !blank(input.address)) patch.address = clean(input.address);
  if (blank(existing.notes) && !blank(input.notes)) patch.notes = clean(input.notes);
  if (Object.keys(patch).length === 0) return existing;
  const [updated] = await db.update(clients).set(patch).where(eq(clients.id, existing.id)).returning();
  return updated;
}

/** Corrects a client's email by hand; blank removes it. */
export async function setClientEmail(db: Db, businessId: string, clientId: string, input: string): Promise<Client> {
  if (!/^[0-9a-f-]{36}$/i.test(clientId)) throw new NotFoundError();
  const email = input.trim() || null;
  if (email && !isEmail(email)) throw new ValidationError("That email address doesn't look right");
  const [row] = await db.update(clients).set({ email }).where(and(eq(clients.id, clientId), eq(clients.businessId, businessId), ne(clients.phone, DELETED))).returning();
  if (!row) throw new NotFoundError();
  return row;
}

export async function searchClients(db: Db, businessId: string, query: string): Promise<Client[]> {
  const q = query.trim();
  const digits = q.replace(/\D/g, '');
  const match = q
    ? or(ilike(clients.name, `%${q}%`), digits.length >= 3 ? ilike(clients.phone, `%${digits.replace(/^0/, '')}%`) : undefined)
    : undefined;
  return db.select().from(clients).where(and(eq(clients.businessId, businessId), ne(clients.phone, DELETED), match)).orderBy(clients.name).limit(50);
}

export async function getClientDetail(db: Db, businessId: string, clientId: string) {
  if (!/^[0-9a-f-]{36}$/i.test(clientId)) throw new NotFoundError();
  const [client] = await db.select().from(clients).where(and(eq(clients.id, clientId), eq(clients.businessId, businessId), ne(clients.phone, DELETED)));
  if (!client) throw new NotFoundError();
  const clientBookings = await db.select({
    id: bookings.id, startsAt: bookings.startsAt, endsAt: bookings.endsAt, status: bookings.status,
    serviceName: services.name, staffName: staff.name,
  }).from(bookings).innerJoin(services, eq(services.id, bookings.serviceId)).innerJoin(staff, eq(staff.id, bookings.staffId))
    .where(and(eq(bookings.businessId, businessId), eq(bookings.clientId, clientId))).orderBy(desc(bookings.startsAt));
  const clientCalls = await db.select().from(calls)
    .where(and(eq(calls.businessId, businessId), eq(calls.clientId, clientId))).orderBy(desc(calls.startedAt));
  return { client, bookings: clientBookings, calls: clientCalls };
}
