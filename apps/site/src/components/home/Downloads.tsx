import Link from 'next/link';
import type { ReactNode } from 'react';
import { PLATFORMS, type Platform, STATION_URL } from '@/lib/release.ts';
import { TEXT_LINK } from './Section.tsx';

const LINUX_BUILDS: readonly (readonly [Platform, Platform])[] = [
    ['appimage-x64', 'appimage-arm64'],
    ['deb-x64', 'deb-arm64'],
    ['rpm-x64', 'rpm-arm64']
];

/** Every build of the latest release, and the ways in without one. */
export function Downloads() {
    return (
        <section id="download" className="border-t border-border">
            <div className="mx-auto grid max-w-[1240px] gap-12 px-5 py-20 sm:px-8 sm:py-32 lg:grid-cols-[minmax(0,1fr)_minmax(0,1.1fr)] lg:gap-16">
                <div className="flex flex-col">
                    <h2 className="font-display text-[44px] leading-[1.02] font-medium tracking-[-0.042em] sm:text-[68px]">Make some room</h2>
                    <p className="mt-6 max-w-[46ch] text-[17px] leading-relaxed text-text-muted">
                        Every download is the latest release, and the app updates itself. The Mac app is signed and notarized. The Windows app is not signed
                        yet, so Windows warns the first time.
                    </p>
                    <dl className="mt-10 max-w-[480px] text-[16px]">
                        <Way term="On a server">
                            <code className="font-mono text-[14px] text-text">npx ruimte</code>
                        </Way>
                        <Way term="In the browser">
                            <a href={STATION_URL} className={TEXT_LINK}>
                                station.ruimte.app
                            </a>
                        </Way>
                        <Way term="First steps">
                            <Link href="/docs/guide/getting-started" className={TEXT_LINK}>
                                Read the guide
                            </Link>
                        </Way>
                    </dl>
                </div>
                <div className="self-start rounded-card border border-border bg-surface p-2 text-[16px]">
                    <Group title="macOS">
                        <Row platforms={['mac']} label={PLATFORMS.mac.format} detail={`for ${PLATFORMS.mac.arch}`} primary />
                    </Group>
                    <Group title="Windows">
                        <Row platforms={['windows']} label={PLATFORMS.windows.format} detail={`for ${PLATFORMS.windows.arch}`} />
                    </Group>
                    <Group title="Linux">
                        {LINUX_BUILDS.map((builds) => (
                            <Row key={builds[0]} platforms={builds} label={PLATFORMS[builds[0]].format} />
                        ))}
                    </Group>
                </div>
            </div>
        </section>
    );
}

function Way({ term, children }: { readonly term: string; readonly children: ReactNode }) {
    return (
        <div className="flex items-baseline justify-between gap-6 border-t border-border py-3.5">
            <dt className="text-text-muted">{term}</dt>
            <dd>{children}</dd>
        </div>
    );
}

function Group({ title, children }: { readonly title: string; readonly children: ReactNode }) {
    return (
        <div className="border-t border-border py-2 first:border-t-0 first:pt-0 last:pb-0">
            <h3 className="px-3 pt-3 pb-1 text-[14px] text-text-muted">{title}</h3>
            <ul>{children}</ul>
        </div>
    );
}

function Row({
    platforms,
    label,
    detail,
    primary = false
}: {
    readonly platforms: readonly Platform[];
    readonly label: string;
    readonly detail?: string;
    readonly primary?: boolean;
}) {
    return (
        <li className="flex items-center gap-2 py-1 pl-3">
            <span className="flex-1">
                {label} {detail !== undefined && <span className="text-text-muted">{detail}</span>}
            </span>
            {platforms.map((platform) => (
                <a
                    key={platform}
                    href={`/download/${platform}`}
                    aria-label={`Download ${PLATFORMS[platform].format} for ${PLATFORMS[platform].os}, ${PLATFORMS[platform].arch}`}
                    className={`inline-flex h-11 items-center justify-center rounded-button px-4 text-[15px] font-medium transition-colors ${primary ? 'bg-white text-black hover:bg-white/90' : 'border border-border-strong hover:bg-surface-hover'}`}
                >
                    {platforms.length > 1 ? PLATFORMS[platform].arch : 'Download'}
                </a>
            ))}
        </li>
    );
}
