import { redirect } from 'next/navigation';
import { eq } from 'drizzle-orm';
import { getSessionUser } from '@/lib/session';
import { getDb } from '@/db';
import { businesses } from '@/db/schema';

export default async function Home() {
  const user = await getSessionUser();
  if (user.role === 'founder') redirect('/admin');
  const db = await getDb();
  const [b] = await db.select({ slug: businesses.slug }).from(businesses).where(eq(businesses.id, user.businessId!));
  redirect(b ? `/b/${b.slug}/calendar` : '/login');
}
