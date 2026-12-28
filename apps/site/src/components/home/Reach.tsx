import Link from 'next/link';
import { STATION_URL } from '@/lib/release.ts';
import { OrbitScene } from './OrbitScene.tsx';
import { SECTION, TEXT_LINK } from './Section.tsx';

/** Where the work runs and how a person gets to it: a server's terminal beside the devices around it. */
export function Reach() {
    return (
        <div className="border-t border-border">
            <section className={SECTION}>
                <div className="grid items-center gap-x-16 gap-y-14 lg:grid-cols-[minmax(0,1.1fr)_minmax(0,1fr)]">
                    <div className="min-w-0">
                        <h2 className="font-display text-[36px] leading-[1.06] font-medium tracking-[-0.038em] sm:text-[56px]">Your machine does the work</h2>
                        <p className="mt-6 max-w-[50ch] text-[17px] leading-relaxed text-text-muted sm:text-[18px]">
                            Terminals and agents run on your machine, not in the window. Close the window or lose the connection, and they carry on.
                        </p>
                        <div className="mt-10 overflow-hidden rounded-picture border border-border bg-term-bg">
                            <div className="border-b border-border px-5 py-3 font-mono text-[14px] text-text-muted">build-box</div>
                            <pre className="overflow-x-auto px-5 py-5 font-mono text-[14px] leading-[1.7] text-term-fg">
                                <Prompt>npx ruimte service install</Prompt>
                                {'\n'}
                                <Prompt>npx ruimte login</Prompt>
                                <span className="text-text-muted">{`Linking build-box to a Ruimte account.

On any device, open this page and sign in:
`}</span>
                                {'  '}
                                <span className="text-ansi-cyan">station.ruimte.app/link?code=BCDF-GHJK</span>
                                <span className="text-text-muted">{`
Check that it shows this code and this machine:
`}</span>
                                {'  '}
                                <span className="text-ansi-green">BCDF-GHJK</span>
                            </pre>
                        </div>
                        <p className="mt-6 text-[16px] leading-relaxed text-text-muted">
                            A Mac with Apple silicon, a Linux box or a Windows PC can be a machine. Open it from the desktop app, from{' '}
                            <a href={STATION_URL} className={TEXT_LINK}>
                                station.ruimte.app
                            </a>{' '}
                            or from your iPhone and iPad. Only your account can open it.{' '}
                            <Link href="/docs/guide/headless" className={TEXT_LINK}>
                                Set up a server
                            </Link>
                        </p>
                    </div>
                    <OrbitScene />
                </div>
            </section>
        </div>
    );
}

function Prompt({ children }: { readonly children: string }) {
    return (
        <>
            <span className="text-ansi-green">~</span> <span className="text-term-dim">$</span> {children}
            {'\n'}
        </>
    );
}
