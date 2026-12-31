import { describe, it, expect } from 'vitest';
import { emailBody, escapeHtml, smsText } from './format';

describe('texts', () => {
  it('uses plain characters, so a text costs what it should', () => {
    expect(smsText('It’s “booked” – 9–10…')).toBe('It\'s "booked" - 9-10...');
    expect(smsText('Zoë, naïve\ncafé\t£45')).toBe('Zoe, naive café £45');
  });

  it('shortens the words but never the link', () => {
    const link = 'https://app.test/b/salon/calls/0b0e7a0c-0000-4000-8000-000000000000';
    const t = smsText('word '.repeat(100), link);
    expect(t.length).toBeLessThanOrEqual(306);
    expect(t.endsWith(`... ${link}`)).toBe(true);
    expect(smsText('Short.', link)).toBe(`Short. ${link}`);
  });

  it('counts characters that take two places', () => {
    const t = smsText('€'.repeat(200));
    expect((t.match(/€/g) ?? []).length * 2 + 3).toBeLessThanOrEqual(306);
  });

  it('allows 134 characters when a name has an emoji, without splitting it', () => {
    const t = smsText(`Booked: Jane 💇 ${'x'.repeat(300)}`);
    expect(t.length).toBeLessThanOrEqual(134);
    expect(t).toContain('💇');
    expect(smsText('💇'.repeat(100))).not.toMatch(/[\uD800-\uDBFF](?![\uDC00-\uDFFF])/);
  });
});

describe('emails', () => {
  it('escapes what callers say, and leaves empty parts out', () => {
    const { html, text } = emailBody('Booked: <b>Jane</b> & co', [
      { heading: 'What they want', text: 'A "cut"\n<script>alert(1)</script>' },
      { heading: 'To do', list: [] },
      { heading: 'Where', text: '' },
      { heading: 'Details', rows: [['Postcode', 'SW4 <7QR>']] },
      { heading: 'To do next', list: ['Ring <Jane>'] },
      { link: { label: 'Open the call', url: 'https://app.test/x?a=1&b=2' } },
    ]);
    expect(html).not.toMatch(/<script>|<b>Jane|<7QR>|<Jane>/);
    expect(html).toContain('&lt;b&gt;Jane&lt;/b&gt; &amp; co');
    expect(html).toContain('href="https://app.test/x?a=1&amp;b=2"');
    expect(html).not.toContain('Where');
    expect(html).not.toMatch(/>To do</);
    expect(text).toContain('Booked: <b>Jane</b> & co');
    expect(text).toContain('Postcode: SW4 <7QR>');
    expect(text).toContain('- Ring <Jane>');
    expect(text).toContain('Open the call: https://app.test/x?a=1&b=2');
    expect(text).not.toContain('Where');
  });

  it('escapeHtml covers quotes', () => expect(escapeHtml(`"'<>&`)).toBe('&quot;&#39;&lt;&gt;&amp;'));
});
