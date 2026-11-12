import type { Metadata } from 'next';
import localFont from 'next/font/local';
import './globals.css';
const vazirmatn = localFont({
  src: '../fonts/Vazirmatn-Variable.ttf',
  variable: '--font-vazirmatn',
  weight: '100 900',
  display: 'swap',
});
export const metadata: Metadata = { title: 'تندر', description: 'هم‌بازی تنیس خودت را پیدا کن.' };
export default function RootLayout({ children }: Readonly<{ children: React.ReactNode }>) {
  return (
    <html lang="fa-IR" dir="rtl" className={vazirmatn.variable}>
      <body>{children}</body>
    </html>
  );
}
