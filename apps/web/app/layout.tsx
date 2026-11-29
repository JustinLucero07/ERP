import type { Metadata } from 'next';
import { IBM_Plex_Sans } from 'next/font/google';
import { NextIntlClientProvider } from 'next-intl';
import type { ReactNode } from 'react';
import { Providers } from './providers';
import './globals.css';

const plex = IBM_Plex_Sans({ subsets: ['latin', 'latin-ext'], weight: ['400', '500', '600'], variable: '--font-plex', display: 'swap' });

export const metadata: Metadata = { title: { default: 'ERP', template: '%s · ERP' } };

export default function RootLayout({ children }: { children: ReactNode }) {
  return (
    <html lang="es" className={plex.variable}>
      <body>
        <NextIntlClientProvider>
          <Providers>{children}</Providers>
        </NextIntlClientProvider>
      </body>
    </html>
  );
}
