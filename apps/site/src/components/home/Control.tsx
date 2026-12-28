import Link from 'next/link';
import { ControlScene } from './ControlScene.tsx';
import { SECTION, SectionHead, TEXT_LINK, WIDE } from './Section.tsx';

/* The permission modes, from the one that asks most to the one that never does. */
const MODES = [
    { name: 'Supervised', asks: 'Asks before commands and file changes' },
    { name: 'Auto-accept edits', asks: 'Asks before commands' },
    { name: 'Auto', asks: 'Asks before actions it does not judge routine' },
    { name: 'Full access', asks: 'Asks nothing' }
] as const;

/** How a person stays in charge: an approval at the desk or on a phone, and a mode per chat. */
export function Control() {
    return (
        <section className={SECTION}>
            <SectionHead title="Say yes from the couch">
                When a chat needs you, it asks in the window and on your iPhone. Answer in one place and the question is gone in the other.
            </SectionHead>
            <div className={`mt-12 sm:mt-14 ${WIDE}`}>
                <ControlScene />
            </div>
            <ol className="mt-16 grid gap-y-6 sm:mt-20 sm:grid-cols-4">
                {MODES.map(({ name, asks }, i) => (
                    <li key={name} className="relative border-l border-border-strong pl-5 sm:border-t sm:border-l-0 sm:pt-6 sm:pr-6 sm:pl-0">
                        <span
                            aria-hidden
                            className="absolute top-1.5 -left-[6px] size-[11px] rounded-full border border-text sm:-top-[6px] sm:left-0"
                            style={{ background: `color-mix(in srgb, var(--text) ${(i / (MODES.length - 1)) * 100}%, var(--ground))` }}
                        />
                        <h3 className="text-[17px] font-medium text-text">{name}</h3>
                        <p className="mt-1.5 text-[15px] leading-6 text-text-muted">{asks}</p>
                    </li>
                ))}
            </ol>
            <p className="mt-10 max-w-[72ch] text-[16px] leading-relaxed text-text-muted">
                You pick the mode per chat. An agent never gives an agent it opens a wider mode than its own.{' '}
                <Link href="/docs/guide/attention" className={TEXT_LINK}>
                    What needs you, and where
                </Link>
            </p>
        </section>
    );
}
