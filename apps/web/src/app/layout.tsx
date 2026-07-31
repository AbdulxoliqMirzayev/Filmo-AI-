import type { Metadata, Viewport } from 'next';
import './globals.css';

export const metadata: Metadata = {
  metadataBase: new URL(process.env.NEXT_PUBLIC_APP_URL ?? 'http://localhost:3000'),
  title: {
    default: 'Filmo AI — AI video dubbing',
    template: '%s · Filmo AI',
  },
  description:
    'Filmo AI recognises the speech in your video, translates it and creates a new dub with AI voices matched to each speaker.',
  applicationName: 'Filmo AI',
  openGraph: {
    type: 'website',
    siteName: 'Filmo AI',
  },
  robots: { index: true, follow: true },
};

export const viewport: Viewport = {
  themeColor: '#080a14',
  width: 'device-width',
  initialScale: 1,
  // Not capping maximumScale: pinch-zoom is an accessibility requirement, and
  // disabling it to stop iOS input zoom is a bad trade.
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return children;
}
