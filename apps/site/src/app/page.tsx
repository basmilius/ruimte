import type { Viewport } from 'next';
import { DownloadButton } from '@/components/DownloadButton.tsx';
import { Film } from '@/components/film/Film.tsx';
import { Galaxy } from '@/components/galaxy/Galaxy.tsx';
import { Agents } from '@/components/home/Agents.tsx';
import { Checks } from '@/components/home/Checks.tsx';
import { Control } from '@/components/home/Control.tsx';
import { Design } from '@/components/home/Design.tsx';
import { Downloads } from '@/components/home/Downloads.tsx';
import { Reach } from '@/components/home/Reach.tsx';
import { WIDE } from '@/components/home/Section.tsx';
import { Toolbox } from '@/components/home/Toolbox.tsx';
import { SiteFooter } from '@/components/SiteFooter.tsx';
import { SiteHeader } from '@/components/SiteHeader.tsx';

export const viewport: Viewport = {
    themeColor: '#000000'
};

export default function Home() {
    return (
        <>
            <a href="#content" className="fixed top-3 left-3 z-50 -translate-y-24 rounded-button bg-text px-4 py-3 text-bg focus:translate-y-0">
                Skip to content
            </a>
            <SiteHeader />

            <main data-ground="black" className="relative isolate [--sky:clamp(340px,54svh,480px)] sm:[--sky:clamp(380px,64svh,680px)]">
                <Galaxy />
                <section id="content" className="relative">
                    <div aria-hidden className="galaxy-shade pointer-events-none absolute inset-0 -z-10" />
                    <div className="mx-auto max-w-[1240px] px-5 sm:px-8">
                        <div className="flex flex-col items-center pt-[calc(var(--sky)*0.82)] text-center">
                            <h1 className="font-display text-[clamp(48px,7.4vw,112px)] leading-[0.98] font-medium tracking-[-0.055em] text-white">
                                Space for AI Engineering.
                            </h1>
                            <p className="mt-6 max-w-[34em] text-[18px] leading-[1.5] text-balance text-[#d2d2d7] sm:text-[21px]">
                                One workspace for your agents, terminals, browsers and code. Agents read what you connect, and keep working when you leave.
                            </p>
                            <div className="mt-9">
                                <DownloadButton />
                            </div>
                        </div>
                        <div id="preview" className={`relative z-10 mt-20 sm:mt-28 ${WIDE}`}>
                            <Film />
                        </div>
                    </div>
                </section>

                <Agents />
                <Checks />
                <Design />
                <Control />
                <Toolbox />
                <Reach />
                <Downloads />
            </main>

            <SiteFooter />
        </>
    );
}
