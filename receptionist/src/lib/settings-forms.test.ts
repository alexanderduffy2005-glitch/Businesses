import { describe, it, expect } from 'vitest';
import { parseGoLiveForm, parseNotificationsForm, parsePrivacyForm, parseServiceForm, parseStaffForm, parseCallerQuestions } from './settings-forms';

const form = (entries: [string, string][]) => { const f = new FormData(); for (const [k, v] of entries) f.append(k, v); return f; };

describe('settings form parsing', () => {
  it('an unticked "Offered to callers" box hides the service', () => {
    const f = form([['id', 'x'], ['name', 'Cut'], ['durationMinutes', '30'], ['bufferMinutes', '0'], ['priceText', '£10'], ['activeField', '1']]);
    expect(parseServiceForm(f).active).toBe(false);
    f.append('active', 'on');
    expect(parseServiceForm(f).active).toBe(true);
  });

  it('a new service with no active box is offered', () => {
    expect(parseServiceForm(form([['name', 'Cut'], ['durationMinutes', '30']])).active).toBe(true);
  });

  it('an unticked "Taking bookings" box takes the staff member off bookings', () => {
    const f = form([['id', 'x'], ['name', 'Sarah'], ['activeField', '1'], ['starts_0', '09:00'], ['ends_0', '17:00'], ['serviceIds', 'a']]);
    const s = parseStaffForm(f);
    expect(s.active).toBe(false);
    expect(s.hours).toEqual([{ weekday: 0, starts: '09:00', ends: '17:00' }]);
    expect(s.serviceIds).toEqual(['a']);
  });

  it('reads caller question rows and drops blank ones', () => {
    const f = form([
      ['cq_id_0', 'keep-me'], ['cq_label_0', 'Postcode'], ['cq_question_0', 'What is your postcode?'], ['cq_required_0', 'on'], ['cq_services_0', 'svc-1'],
      ['cq_label_1', ''], ['cq_question_1', ''],
      ['cq_label_2', 'Urgency'], ['cq_question_2', 'How urgent is it?'],
    ]);
    const qs = parseCallerQuestions(f);
    expect(qs).toHaveLength(2);
    expect(qs[0]).toEqual({ id: 'keep-me', label: 'Postcode', question: 'What is your postcode?', required: true, serviceIds: ['svc-1'] });
    expect(qs[1]).toMatchObject({ label: 'Urgency', required: false, serviceIds: null });
    expect(qs[1].id).toMatch(/^[0-9a-f-]{36}$/);
  });

  it('reads where notifications go', () => {
    expect(parseNotificationsForm(form([['notifyMobile', ' 07700 900123 '], ['notifyEmail', ''], ['sms', 'on']]))).toEqual({
      notifyMobile: '07700 900123', notifyEmail: null, callBackHangUps: false,
      notificationPrefs: { sms: true, email: false, weeklyReport: false },
    });
  });

  it('reads staff contact details, and leaves them alone when the form has none', () => {
    const f = form([['name', 'Sarah'], ['mobile', '07700 900222'], ['email', ''], ['sendJobSheetsField', '1'], ['sendJobSheets', 'on']]);
    expect(parseStaffForm(f)).toMatchObject({ mobile: '07700 900222', email: null, sendJobSheets: true });
    expect(parseStaffForm(form([['name', 'Sarah'], ['sendJobSheetsField', '1']])).sendJobSheets).toBe(false);
    const bare = parseStaffForm(form([['name', 'Sarah']]));
    expect([bare.mobile, bare.email, bare.sendJobSheets]).toEqual([undefined, undefined, undefined]);
  });
});

describe('privacy and going live', () => {
  const form = (o: Record<string, string>) => { const f = new FormData(); for (const [k, v] of Object.entries(o)) f.set(k, v); return f; };
  it('reads the days and the contact; anything that is not a whole number is refused later', () => {
    expect(parsePrivacyForm(form({ recordingDays: ' 45 ', privacyContact: ' a@b.test ' }))).toEqual({ recordingDays: 45, privacyContact: 'a@b.test' });
    expect(parsePrivacyForm(form({ recordingDays: '45.5' }))).toEqual({ recordingDays: 0, privacyContact: null });
  });
  it('reads the dates, and a blank one means not done yet', () => {
    expect(parseGoLiveForm(form({ handlesHealth: 'on', agreementSignedOn: '2027-01-04', dpiaDoneOn: '', callerIdCheckedOn: '2027-01-05' }))).toEqual({ handlesHealth: true, agreementSignedOn: '2027-01-04', privacyLinkedOn: null, dpiaDoneOn: null, callerIdCheckedOn: '2027-01-05' });
  });
});
