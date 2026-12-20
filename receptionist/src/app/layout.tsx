import type { Metadata } from 'next';
import './globals.css';

export const metadata: Metadata = { title: 'Receptionist', description: 'Calls, bookings and clients for your business' };

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en-GB">
      <body>{children}</body>
    </html>
  );
}
