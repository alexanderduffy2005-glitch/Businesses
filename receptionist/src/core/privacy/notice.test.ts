import { describe, expect, it } from 'vitest';
import type { Business } from '@/db/schema';
import { displayPhone } from '../phone';
import { privacyNotice } from './notice';

const biz = (over: Partial<Business> = {}) => ({
  name: 'Demo Salon', phoneNumber: '+441632960001', recordingDays: 90, privacyContact: null, handlesHealth: false, requiresAddress: false, callBackHangUps: true,
  notifyMobile: '+447700900001', notifyEmail: 'private@owner.test', ...over,
}) as Business;
const all = (b: Business, company = 'Ring Ltd', back = true) => privacyNotice(b, company, back).flatMap((s) => [s.heading, ...s.paragraphs]).join('\n');

describe('the privacy page', () => {
  it('has a part for each thing people need to know', () => {
    expect(privacyNotice(biz(), 'Ring Ltd', true).map((s) => s.heading)).toEqual(['Who is responsible', 'What happens when you call', 'What we keep and why', 'How long we keep it', 'Your rights', 'How to complain']);
  });
  it('says how long recordings are kept, from the setting', () => {
    expect(all(biz({ recordingDays: 45 }))).toContain('Recordings are deleted after 45 days');
  });
  it('says what happens to people who never book', () => {
    expect(all(biz())).toContain('If you call but never book, the notes of your call, your name and your number are deleted after 12 months.');
  });
  it('says calls are answered by an AI assistant and recorded', () => {
    expect(all(biz())).toContain('answered by an AI assistant');
    expect(all(biz())).toMatch(/recorded/);
  });
  it('gives a way to ask and to complain', () => {
    expect(all(biz({ privacyContact: 'privacy@demo.test' }))).toContain('privacy@demo.test');
    expect(all(biz())).toContain(`ring ${displayPhone('+441632960001')}`);
    expect(all(biz({ phoneNumber: null }))).toContain('Ask any member of the team');
    expect(all(biz())).toContain('within 30 days');
    expect(all(biz())).toContain('ico.org.uk');
  });
  it('says more for a business that hears health details', () => {
    expect(all(biz())).not.toMatch(/health/i);
    expect(all(biz({ handlesHealth: true }))).toMatch(/health/i);
  });
  it("never shows the owner's own mobile or email", () => {
    for (const b of [biz(), biz({ phoneNumber: null })]) expect(all(b)).not.toMatch(/7700 ?900001|private@owner/);
  });
  it('reads properly before the company has a name', () => {
    expect(all(biz(), '')).toContain('a company that runs the phone service for us');
  });
});

it('only says we may ring back when we may', () => {
  expect(all(biz({ callBackHangUps: true }))).toContain('we may ring you back');
  expect(all(biz({ callBackHangUps: true }), 'Ring Ltd', false)).not.toContain('ring you back');
  expect(all(biz({ callBackHangUps: false }))).not.toContain('ring you back');
});
