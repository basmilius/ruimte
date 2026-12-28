import Link from 'next/link';
import { Handoff } from './Handoff.tsx';
import { PROVIDERS } from './providers.ts';
import { SECTION, SectionHead, TEXT_LINK } from './Section.tsx';

/** One chat with others working for it, then every CLI that can take either part, with the models its picker lists. */
export function Agents() {
    return (
        <section id="features" className={SECTION}>
            <SectionHead title="Your agent has agents">
                A chat hands parts of its work to other agents, from any lab, and goes to sleep. It wakes once they are all done, and goes on with what they
                found.
            </SectionHead>
            <Handoff />
            <p className="mt-4 max-w-[72ch] text-[16px] leading-relaxed text-text-muted">
                Their questions and approvals come to you. Let one work in a Git worktree and it has a branch of its own.{' '}
                <Link href="/docs/guide/delegation" className={TEXT_LINK}>
                    How delegation works
                </Link>
            </p>
            <div className="mt-24 sm:mt-32">
                <h3 className="font-display text-[28px] leading-[1.1] font-medium tracking-[-0.03em] sm:text-[40px]">Any of these can lead, or help</h3>
                <p className="mt-4 max-w-[60ch] text-[17px] leading-relaxed text-text-muted">
                    Ruimte runs the CLIs on your own machine, with the login they have there. You pick a model per chat.
                </p>
            </div>
            <table className="mt-10 block w-full text-left sm:mt-12 sm:table">
                <thead className="sr-only">
                    <tr>
                        <th scope="col">Agent</th>
                        <th scope="col">Models</th>
                        <th scope="col">Runs on</th>
                    </tr>
                </thead>
                <tbody className="block border-b border-border sm:table-row-group">
                    {PROVIDERS.map(({ name, mark, cutOut = false, models, note, access }) => (
                        <tr key={name} className="block border-t border-border py-4 sm:table-row sm:py-0">
                            <th scope="row" className="block pr-6 font-normal sm:table-cell sm:py-5 sm:align-middle">
                                <span className="flex items-center gap-4 font-display text-[22px] tracking-[-0.025em] whitespace-nowrap text-text sm:text-[28px]">
                                    <svg viewBox="0 0 24 24" fill="currentColor" aria-hidden className="size-5 shrink-0 sm:size-6">
                                        <path d={mark} fillRule={cutOut ? 'evenodd' : 'nonzero'} />
                                    </svg>
                                    {name}
                                </span>
                            </th>
                            <td className="mt-2 block pl-9 font-mono text-[14px] leading-6 text-text-muted sm:mt-0 sm:table-cell sm:py-5 sm:pl-0 sm:align-middle">
                                {note ?? (
                                    <span className="flex flex-wrap gap-x-6">
                                        {models.map((model) => (
                                            <span key={model} className="whitespace-nowrap">
                                                {model}
                                            </span>
                                        ))}
                                    </span>
                                )}
                            </td>
                            <td className="hidden py-5 pl-6 text-right font-mono text-[14px] whitespace-nowrap text-text-muted md:table-cell md:align-middle">
                                {access}
                            </td>
                        </tr>
                    ))}
                </tbody>
            </table>
            <p className="mt-8 max-w-[72ch] text-[16px] leading-relaxed text-text-muted">
                Settings, Providers adds agents from the public agent registry. Any other CLI runs in a terminal.{' '}
                <Link href="/docs/guide/chats" className={TEXT_LINK}>
                    How chats work
                </Link>
            </p>
        </section>
    );
}
