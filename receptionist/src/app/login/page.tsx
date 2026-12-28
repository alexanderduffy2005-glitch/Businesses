import { safeNext } from '@/lib/safe-next';
import { LoginForm } from './LoginForm';

export default async function LoginPage({ searchParams }: { searchParams: Promise<{ next?: string }> }) {
  return <main className="login"><LoginForm next={safeNext((await searchParams).next)} /></main>;
}
