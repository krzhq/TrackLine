import type { Metadata, Viewport } from 'next';
import './globals.css';
import '@fontsource-variable/inter';
import './track.css';
import './workspace.css';
import { SiteHeader } from '@/components/site-header';
import { PwaRegister } from '@/components/pwa-register';
import { LocaleProvider } from '@/lib/i18n';

export const metadata: Metadata = {
  title: 'Trackline',
  description: 'Координация добровольческих поисков в городе и лесопарках.',
  applicationName: 'Trackline',
};

export const viewport: Viewport = {
  themeColor: '#242426',
  width: 'device-width',
  initialScale: 1,
};

export default function RootLayout({ children }: Readonly<{ children: React.ReactNode }>) {
  return <html lang="ru"><body className="min-h-screen"><PwaRegister/><LocaleProvider><SiteHeader/>{children}</LocaleProvider></body></html>;
}
