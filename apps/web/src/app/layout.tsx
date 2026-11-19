import { messages } from '@/locales/fa-IR';
import type { Metadata } from 'next';
import localFont from 'next/font/local';
import './globals.css';
import { SignOutLifecycle } from '@/components/auth/sign-out-lifecycle';
const vazirmatn = localFont({
  src: '../fonts/Vazirmatn-Variable.ttf',
  variable: '--font-vazirmatn',
  weight: '100 900',
  display: 'swap',
});
export const metadata: Metadata = { title: messages.brand, description: messages.description };
export default function RootLayout({ children }: Readonly<{ children: React.ReactNode }>) {
  return (
    <html lang="fa-IR" dir="rtl" className={vazirmatn.variable}>
      <body>
        <SignOutLifecycle />
        {children}
      </body>
    </html>
  );
}
