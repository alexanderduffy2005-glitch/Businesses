import { test, expect } from '@playwright/test';
import fs from 'node:fs';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { codeAt } from '../src/core/two-step';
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

test("the owner's job sheet email appears under Messages", async ({ page, baseURL }) => {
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

test('the founder sets a plan, the owner pays, and both see it', async ({ page }) => {
  const s = seed();
  const row = page.getByRole('row').filter({ has: page.getByRole('link', { name: 'Demo Salon' }) });
  const plan = page.locator('#plan');
  await login(page, 'founder@example.com', 'founder-pass');
  await page.getByRole('link', { name: 'Demo Salon' }).click();
  await plan.getByLabel('Monthly fee (£)').fill('99');
  await plan.getByLabel('Minutes included').fill('300');
  await plan.getByLabel('Extra minute (pence)').fill('25');
  await plan.getByRole('button', { name: 'Save plan' }).click();
  await plan.getByRole('button', { name: 'Send payment link' }).click();
  await expect(plan.getByText('Payment link on its way to the owner')).toBeVisible();
  await page.goto('/admin');
  await expect(row).toContainText('Waiting for card');

  await page.context().clearCookies();
  await page.goto(`/b/${s.slug}/billing`);
  await expect(page).toHaveURL(/\/login/);
  await page.getByLabel('Email').fill('owner@example.com');
  await page.getByLabel('Password').fill('owner-pass');
  await page.getByRole('button', { name: 'Sign in' }).click();
  await expect(page.getByRole('heading', { name: 'Billing' })).toBeVisible();
  await page.getByRole('button', { name: 'Set up payment' }).click();
  await expect(page.getByText('Nobody is charged', { exact: false })).toBeVisible();
  await page.getByRole('button', { name: 'Pay', exact: true }).click();
  await expect(page.getByRole('region', { name: 'Your plan' })).toContainText('£99 a month');
  await expect(page.getByRole('region', { name: 'Invoices' }).getByRole('row').nth(1)).toContainText(/£99.*Paid/);

  await page.context().clearCookies();
  await login(page, 'founder@example.com', 'founder-pass');
  await expect(row).toContainText('Paid');
  await page.getByRole('link', { name: 'Demo Salon' }).click();
  await plan.getByRole('button', { name: 'Pretend: the next bill fails' }).click();
  await expect(plan.getByRole('status')).toBeVisible();
  await page.goto('/admin');
  await expect(page.getByRole('row').nth(1)).toContainText(/Demo Salon.*Payment failed/);

  await page.context().clearCookies();
  await login(page, 'staff@example.com', 'staff-pass');
  await expect(page.getByRole('navigation', { name: 'Main' }).getByRole('link', { name: 'Billing' })).toHaveCount(0);
  expect((await page.goto(`/b/${s.slug}/billing`))?.status()).toBe(404);
});

test('an owner downloads and then deletes a client', async ({ page, baseURL }) => {
  const s = seed();
  await login(page, 'owner@example.com', 'owner-pass');
  const open = async () => {
    await page.goto(`/b/${s.slug}/clients`);
    await page.getByRole('link', { name: 'Sofia Rossi' }).click();
    await expect(page.getByRole('heading', { name: 'Sofia Rossi' })).toBeVisible();
  };
  const remove = async () => {
    await page.getByText('Delete this client').first().click();
    await expect(page.getByRole('button', { name: 'Delete this client' })).toBeDisabled();
    await page.getByLabel('Type Sofia Rossi to confirm').fill('sofia rossi');
    await page.getByRole('button', { name: 'Delete this client' }).click();
  };
  await open();
  await remove();
  await expect(page.getByText(/Cancel their booking on .* first/)).toBeVisible();

  for (let left = 2; left > 0; left--) {
    await open();
    const upcoming = page.getByRole('row').filter({ hasText: 'Upcoming' });
    await expect(upcoming).toHaveCount(left);
    await upcoming.first().getByRole('link').click();
    await page.getByRole('button', { name: 'Cancel booking' }).click();
    await page.getByRole('button', { name: 'Yes, cancel it' }).click();
    await expect(page).toHaveURL(/calendar\?/);
  }

  await open();
  const [file] = await Promise.all([page.waitForEvent('download'), page.getByRole('link', { name: 'Download their data' }).click()]);
  expect(file.suggestedFilename()).toMatch(/^client-data-\d{4}-\d{2}-\d{2}\.zip$/);
  expect(fs.readFileSync(await file.path()).subarray(0, 2).toString()).toBe('PK');

  await remove();
  await expect(page.getByText("We're still telling people that their booking is cancelled.", { exact: false })).toBeVisible();
  await expect(async () => {
    expect((await fetch(`${baseURL}/api/notify`, { method: 'POST', headers: { authorization: 'Bearer test-notify' } })).status).toBe(200);
    await open();
    await remove();
    await expect(page).toHaveURL(new RegExp(`/b/${s.slug}/clients$`), { timeout: 3000 });
  }).toPass({ timeout: 30_000 });
  await expect(page.getByRole('link', { name: 'Emma Clarke' })).toBeVisible();
  await expect(page.getByText('Sofia Rossi')).toHaveCount(0);

  await page.goto(`/b/${s.slug}/settings/access`);
  await expect(page.getByRole('row').filter({ hasText: 'Deleted a client' })).toContainText('Olivia (owner)');
});

test('anyone can read the privacy page', async ({ page }) => {
  await page.goto('/privacy/demo-salon');
  await expect(page.getByRole('heading', { name: 'How Demo Salon looks after your information' })).toBeVisible();
  await expect(page.getByText('answered by an AI assistant', { exact: false })).toBeVisible();
  await expect(page.getByText('Recordings are deleted after 90 days.')).toBeVisible();
  expect((await page.goto('/privacy/no-such-business'))?.status()).toBe(404);
});

test('two-step sign-in: set up, signed out, and back in with a code', async ({ page }) => {
  const code = (secret: string, ahead = 0) => codeAt(secret, Math.floor(Date.now() / 30_000) + ahead);
  await login(page, 'other@example.com', 'other-pass');
  await page.getByRole('link', { name: 'Security' }).click();
  await page.getByRole('button', { name: 'Set up' }).click();
  await expect(page.getByRole('img', { name: 'Code to scan' })).toBeVisible();
  const secret = (await page.getByTestId('secret').textContent())!;
  await page.getByLabel('Code from the app').fill('000000');
  await page.getByRole('button', { name: 'Turn on' }).click();
  await expect(page.getByText("That code isn't right", { exact: false })).toBeVisible();
  await page.getByLabel('Code from the app').fill(code(secret));
  await page.getByRole('button', { name: 'Turn on' }).click();
  await expect(page.getByRole('list', { name: 'Backup codes' }).getByRole('listitem')).toHaveCount(10);
  const backup = (await page.getByRole('list', { name: 'Backup codes' }).getByRole('listitem').first().textContent())!;
  await page.getByLabel('I have saved them').check();
  await page.getByRole('link', { name: 'Carry on' }).click();
  await expect(page).toHaveURL(/calendar/);
  await page.getByRole('button', { name: 'Sign out' }).click();

  await login(page, 'other@example.com', 'other-pass', false);
  await page.getByLabel('Code from your phone app').fill(code(secret, 1));
  await page.getByRole('button', { name: 'Sign in' }).click();
  await expect(page).toHaveURL(/calendar/);
  await page.getByRole('button', { name: 'Sign out' }).click();
  await login(page, 'other@example.com', 'other-pass', false);
  await page.getByLabel('Code from your phone app').fill(backup);
  await page.getByRole('button', { name: 'Sign in' }).click();
  await expect(page).toHaveURL(/calendar/);
});

test('removing a login signs that person out at once', async ({ page, browser }) => {
  const staff = await (await browser.newContext()).newPage();
  await login(staff, 'staff@example.com', 'staff-pass');
  await login(page, 'founder@example.com', 'founder-pass');
  await page.getByRole('link', { name: 'Demo Salon' }).click();
  page.on('dialog', (d) => d.accept());
  await page.getByRole('listitem', { name: 'Sam (staff)' }).getByRole('button', { name: 'Remove' }).click();
  await expect(page.getByRole('listitem', { name: 'Sam (staff)' })).toHaveCount(0);
  await staff.reload();
  await expect(staff).toHaveURL(/\/login/);
});

test('the founder: approved list, a new business from practice to live, System, and two-step sign-in', async ({ page }) => {
  await login(page, 'founder@example.com', 'founder-pass');
  await page.getByRole('link', { name: 'Approved list' }).click();
  await expect(page.getByRole('heading', { name: 'Approved list' })).toBeVisible();
  await page.getByLabel('Name', { exact: true }).fill('Alex');
  await page.getByLabel('Phone number they ring from').fill('07700 900321');
  await page.getByRole('button', { name: 'Add' }).click();
  await expect(page.getByRole('listitem', { name: 'Alex' })).toContainText('07700 900321');

  await page.getByRole('link', { name: 'System' }).click();
  await expect(page.getByRole('row', { name: /^Texts Pretend/ })).toBeVisible();
  await page.getByRole('button', { name: 'Check connections' }).click();
  await expect(page.getByRole('listitem').filter({ hasText: 'Recordings: OK' })).toBeVisible();
  await page.getByRole('button', { name: 'Send test' }).click();
  await expect(page.getByText('Text: pretend, nothing was sent.')).toBeVisible();

  await page.getByRole('link', { name: 'Businesses' }).click();
  await page.getByLabel('Business name').fill('Brand New Barber');
  await page.getByRole('button', { name: 'Create business' }).click();
  await expect(page.getByRole('heading', { name: 'Brand New Barber Practice' })).toBeVisible();
  let asked = '';
  page.once('dialog', (d) => { asked = d.message(); void d.accept(); });
  await page.getByRole('button', { name: 'Go live' }).click();
  await expect(page.getByRole('heading', { name: 'Brand New Barber Live' })).toBeVisible();
  expect(asked).toContain('- Phone number set');
  expect(asked).toContain('Go live anyway?');

  await page.getByRole('link', { name: 'Security' }).click();
  await page.getByRole('button', { name: 'Set up' }).click();
  const secret = (await page.getByTestId('secret').textContent())!;
  const code = (ahead: number) => codeAt(secret, Math.floor(Date.now() / 30_000) + ahead);
  await page.getByLabel('Code from the app').fill(code(0));
  await page.getByRole('button', { name: 'Turn on' }).click();
  await page.getByLabel('I have saved them').check();
  await page.getByRole('link', { name: 'Carry on' }).click();
  await page.getByRole('button', { name: 'Sign out' }).click();
  await login(page, 'founder@example.com', 'founder-pass', false);
  await page.getByLabel('Code from your phone app').fill(code(1));
  await page.getByRole('button', { name: 'Sign in' }).click();
  await expect(page).toHaveURL(/\/admin/);
});

test('a forgotten password gives the same answer for anyone, and a used-up link says so', async ({ page }) => {
  for (const email of ['owner@example.com', 'nobody@example.com']) {
    await page.goto('/login');
    await page.getByRole('link', { name: 'Forgotten your password?' }).click();
    await expect(page.getByRole('heading', { name: 'Forgotten password' })).toBeVisible();
    await page.getByLabel('Email').fill(email);
    await page.getByRole('button', { name: 'Email me a link' }).click();
    await expect(page.getByText("If that address has a login, we've sent it a link.", { exact: false })).toBeVisible();
  }
  const res = await page.goto('/login/reset?token=not-a-real-one');
  expect(res?.headers()['referrer-policy']).toBe('no-referrer');
  await page.getByLabel('New password').fill('a-new-password');
  await page.getByRole('button', { name: 'Save password' }).click();
  await expect(page.getByText('This link has run out or been used.', { exact: false })).toBeVisible();
});
