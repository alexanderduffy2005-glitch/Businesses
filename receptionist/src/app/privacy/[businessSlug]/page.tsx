import { cache } from 'react';
import { eq } from 'drizzle-orm';
import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { getDb } from '@/db';
import { businesses } from '@/db/schema';
import { getCompany } from '@/core/billing/company';
import { privacyNotice } from '@/core/privacy/notice';
import { callBacksAllowed } from '@/core/stage';

type Props = { params: Promise<{ businessSlug: string }> };

const load = cache(async (slug: string) => {
  const [b] = await (await getDb()).select().from(businesses).where(eq(businesses.slug, slug));
  return b ?? null;
});

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const b = await load((await params).businessSlug);
  // Not for search engines until the business is really taking calls.
  return b ? { title: `Privacy · ${b.name}`, description: `How ${b.name} looks after your information`, ...(b.phoneNumber && b.stage === 'live' ? {} : { robots: { index: false } }) } : { robots: { index: false } };
}

/** Public: no login, and nothing on it that is not already public. */
export default async function PrivacyPage({ params }: Props) {
  const b = await load((await params).businessSlug);
  if (!b) notFound();
  const db = await getDb();
  const sections = privacyNotice(b, (await getCompany(db)).name, await callBacksAllowed(db, b));
  return (
    <main className="notice">
      <h1>How {b.name} looks after your information</h1>
      {sections.map((s) => (
        <section key={s.heading}>
          <h2>{s.heading}</h2>
          {s.paragraphs.map((p) => <p key={p}>{p}</p>)}
        </section>
      ))}
    </main>
  );
}
