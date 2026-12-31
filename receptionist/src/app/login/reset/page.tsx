import type { Metadata } from 'next';
import { ResetForm } from './ResetForm';

export const metadata: Metadata = { referrer: 'no-referrer', robots: { index: false } };

export default async function ResetPage({ searchParams }: { searchParams: Promise<{ token?: string | string[] }> }) {
  const { token } = await searchParams;
  return <main className="login"><ResetForm token={typeof token === 'string' ? token : ''} /></main>;
}
