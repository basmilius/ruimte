import type { Metadata, Viewport } from 'next';
import { Geist, JetBrains_Mono, Kalam } from 'next/font/google';
import type { ReactNode } from 'react';
import { MotionProvider } from '@/components/MotionPreferences.tsx';
import './globals.css';

const geist = Geist({ subsets: ['latin'], variable: '--font-geist', display: 'swap' });
const jetbrains = JetBrains_Mono({ subsets: ['latin'], variable: '--font-jetbrains', display: 'swap' });
const kalam = Kalam({ subsets: ['latin'], weight: '400', variable: '--font-kalam', display: 'swap', preload: false });

export const metadata: Metadata = {
    metadataBase: new URL('https://ruimte.app'),
    title: 'Ruimte: Space for AI Engineering',
    description:
        'One workspace for your agents, terminals, browsers and code. Ruimte shows which agent is waiting on you, keeps sessions running when you close the window, and opens your projects on any machine.',
    openGraph: {
        title: 'Ruimte',
        description: 'Space for AI Engineering. One workspace for your agents, terminals, browsers and code.',
        url: 'https://ruimte.app',
        siteName: 'Ruimte',
        type: 'website'
    }
};

export const viewport: Viewport = {
    themeColor: '#0d0d10',
    colorScheme: 'dark'
};

export default function RootLayout({ children }: { readonly children: ReactNode }) {
    return (
        // `globals.css` scrolls smoothly; with this Next turns that off while it moves to the top of a new page, which it otherwise animates and leaves short.
        <html lang="en" data-theme="dark" data-scroll-behavior="smooth" className={`${geist.variable} ${jetbrains.variable} ${kalam.variable}`}>
            <body>
                <MotionProvider>{children}</MotionProvider>
            </body>
        </html>
    );
}
