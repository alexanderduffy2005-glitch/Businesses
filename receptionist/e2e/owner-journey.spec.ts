import { test, expect } from '@playwright/test';
import fs from 'node:fs';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { playScenario } from '../src/voice/sim';
import { scenarios } from '../src/voice/scenarios';

type Seed = { slug: string; emmaDate: string; tomDate: string; otherSlug: string; otherBookingId: string; phoneNumber: string; otherPhoneNumber: string };
const seed = (): Seed => JSON.parse(fs.readFileSync(path.join(__dirname, '.seed.json'), 'utf8'));

async function login(page: import('@playwright/test').Page, email: string, password: string, expectSuccess = true) {
  await page.goto('/login');
  await page.getByLabel('Email').fill(email);
  await page.getByLabel('Password').fill(password);
  await page.getByRole('button', { name: 'Sign in' }).click();
  if (expectSuccess) await expect(page).not.toHaveURL(/\/login/);
}

test('owner opens a booking, reschedules it and cancels another', async ({ page }) => {
  const s = seed();
  await login(page, 'owner@example.com', 'owner-pass');
  await expect(page).toHaveURL(new RegExp(`/b/${s.slug}/calendar`));

  await page.goto(`/b/${s.slug}/calendar?date=${s.emmaDate}&view=day`);
  await page.getByRole('link', { name: /^Emma Clarke, Cut & colour, 09:00/ }).click();
  const panel = page.locator('.cal-aside');
  await expect(panel.getByRole('heading', { name: 'Emma Clarke' })).toBeVisible();
  await expect(panel.getByText('Returning client', { exact: false })).toBeVisible();
  await expect(panel.getByText('4 previous visits', { exact: false })).toBeVisible();

  await panel.getByRole('button', { name: 'Reschedule' }).click();
  const times = panel.getByRole('group', { name: 'Free times' });
  await times.getByRole('button', { name: /^14:00 with Sarah$/ }).click();
  await panel.getByRole('button', { name: 'Move booking' }).click();
  await expect(page.getByRole('link', { name: /^Emma Clarke, Cut & colour, 14:00/ })).toBeVisible();

  await page.goto(`/b/${s.slug}/calendar?date=${s.tomDate}&view=day`);
  await page.getByRole('link', { name: /^Tom Hughes, Beard trim/ }).click();
  await page.getByRole('button', { name: 'Cancel booking' }).click();
  await page.getByRole('button', { name: 'Yes, cancel it' }).click();
  await expect(page).toHaveURL(new RegExp(`/b/${s.slug}/calendar\\?date=${s.tomDate}`));
  await expect(page.getByRole('link', { name: /^Tom Hughes, Beard trim/ })).toHaveCount(0);
});

test('owner creates a booking by clicking an empty time', async ({ page }) => {
  const s = seed();
  await login(page, 'owner@example.com', 'owner-pass');
  await page.goto(`/b/${s.slug}/calendar?date=${s.emmaDate}&view=day&new=any`);
  const form = page.getByRole('form', { name: 'New booking' });
  await form.getByLabel('Client name').fill('Aisha Khan');
  await form.getByLabel('Phone').fill('07700 900555');
  await form.getByLabel('Service').selectOption({ label: 'Gel nails (60 min)' });
  await form.getByRole('group', { name: 'Free times' }).getByRole('button', { name: /^11:00 with Priya$/ }).click();
  await form.getByRole('button', { name: 'Book' }).click();
  await expect(page.locator('.cal-aside').getByRole('heading', { name: 'Aisha Khan' })).toBeVisible();
  await expect(page.getByRole('link', { name: /^Aisha Khan, Gel nails, 11:00/ })).toBeVisible();
});

test("an owner cannot see another business's booking", async ({ page }) => {
  const s = seed();
  await login(page, 'owner@example.com', 'owner-pass');
  await expect(page).toHaveURL(/calendar/);
  const r1 = await page.goto(`/b/${s.otherSlug}/calendar`);
  expect(r1?.status()).toBe(404);
  const r2 = await page.goto(`/b/${s.slug}/calendar/booking/${s.otherBookingId}`);
  expect(r2?.status()).toBe(404);
});

test('wrong password shows an error', async ({ page }) => {
  await login(page, 'owner@example.com', 'nope-nope', false);
  await expect(page.getByRole('alert').filter({ hasText: 'password' })).toHaveText('Email or password is wrong');
  await expect(page).toHaveURL(/\/login/);
});

test('founder sees the admin list and a business setup page', async ({ page }) => {
  await login(page, 'founder@example.com', 'founder-pass');
  await expect(page).toHaveURL(/\/admin$/);
  await page.getByRole('link', { name: 'Demo Salon' }).click();
  await expect(page.getByRole('heading', { name: 'Opening hours' })).toBeVisible();
});

test('after 5 wrong passwords the login locks for that email', async ({ page }) => {
  for (let i = 0; i < 5; i++) {
    await login(page, 'locked@example.com', `wrong-${i}`, false);
    await expect(page.getByRole('alert').filter({ hasText: 'password' })).toBeVisible();
  }
  await login(page, 'locked@example.com', 'wrong-again', false);
  await expect(page.getByRole('alert').filter({ hasText: 'Too many' })).toHaveText('Too many attempts. Try again in 15 minutes.');
});

test('staff logins see the calendar but not calls or settings', async ({ page }) => {
  const s = seed();
  await login(page, 'staff@example.com', 'staff-pass');
  await expect(page.getByRole('navigation', { name: 'Main' }).getByRole('link', { name: 'Calls' })).toHaveCount(0);
  expect((await page.goto(`/b/${s.slug}/calls`))?.status()).toBe(404);
  expect((await page.goto(`/b/${s.slug}/settings`))?.status()).toBe(404);
  await page.goto(`/b/${s.slug}/calendar?date=${s.emmaDate}&view=day`);
  await page.getByRole('link', { name: /^Emma Clarke, Cut & colour/ }).click();
  await expect(page.locator('.cal-aside').getByRole('heading', { name: 'Emma Clarke' })).toBeVisible();
  await expect(page.locator('.cal-aside').getByText('Call summary')).toHaveCount(0);
});

test('a simulated call shows its job sheet to the owner', async ({ page, baseURL }) => {
  const s = seed();
  const send = (body: unknown, secret: string) => fetch(`${baseURL}/api/voice/vapi`, {
    method: 'POST', headers: { 'content-type': 'application/json', 'x-vapi-secret': secret }, body: JSON.stringify(body),
  });
  const played = await playScenario(scenarios.find((x) => x.name === 'new-booking')!, send,
    { providerCallId: `e2e-${randomUUID()}`, to: s.phoneNumber, secret: 'test-secret', startedAt: new Date() });
  expect(played.every((p) => p.status === 200)).toBe(true);
  const booked = played.flatMap((p) => (p.body as { results?: { name: string; result?: string }[] }).results ?? []).find((r) => r.name === 'book');
  const bookingId = (JSON.parse(booked!.result!.split('\n')[1]) as { bookingId: string }).bookingId;

  await login(page, 'owner@example.com', 'owner-pass');
  await page.goto(`/b/${s.slug}/calls`);
  const row = page.getByRole('row').filter({ hasText: 'Jane Doe' });
  await row.getByRole('link').click();
  await expect(page).toHaveURL(new RegExp(`/b/${s.slug}/calls/[0-9a-f-]{36}$`));
  const sheet = page.getByRole('region', { name: 'Job sheet' });
  await expect(async () => {
    await page.reload();
    await expect(sheet).toContainText('Cut & colour', { timeout: 1000 });
  }).toPass({ timeout: 20_000 });

  await page.context().clearCookies();
  await login(page, 'staff@example.com', 'staff-pass');
  await page.goto(`/b/${s.slug}/calendar/booking/${bookingId}`);
  await expect(page.getByRole('heading', { name: 'Jane Doe' })).toBeVisible();
  await expect(page.getByRole('region', { name: 'Job sheet' })).toHaveCount(0);
});

test("the owner's job sheet email appears in the test outbox", async ({ page, baseURL }) => {
  const s = seed();
  const send = (body: unknown, secret: string) => fetch(`${baseURL}/api/voice/vapi`, {
    method: 'POST', headers: { 'content-type': 'application/json', 'x-vapi-secret': secret }, body: JSON.stringify(body),
  });
  const played = await playScenario(scenarios.find((x) => x.name === 'new-caller')!, send,
    { providerCallId: `e2e-${randomUUID()}`, to: s.phoneNumber, secret: 'test-secret', startedAt: new Date() });
  expect(played.every((p) => p.status === 200)).toBe(true);
  expect((await fetch(`${baseURL}/api/notify`, { method: 'POST' })).status).toBe(401);

  await login(page, 'founder@example.com', 'founder-pass');
  // The owner's texts wait until morning if this runs at night, so look at the email and the client's text.
  const email = page.getByRole('article').filter({ hasText: 'Job sheet · email to the owner' }).filter({ hasText: 'Booked: Priya Shah' });
  await expect(async () => {
    const r = await fetch(`${baseURL}/api/notify`, { method: 'POST', headers: { authorization: 'Bearer test-notify' } });
    expect(await r.json()).toMatchObject({ errors: [] });
    await page.goto('/admin/outbox');
    await expect(email).toBeVisible({ timeout: 1000 });
  }).toPass({ timeout: 30_000 });
  await expect(email.frameLocator('iframe').getByText('Priya Shah').first()).toBeVisible();
  await expect(page.getByRole('article').filter({ hasText: 'Confirmation · text to 07700 900777' })).toContainText("you're booked for Cut & colour");

  await page.context().clearCookies();
  await login(page, 'staff@example.com', 'staff-pass');
  expect((await page.goto('/admin/outbox'))?.status()).toBe(404);
});
