import Link from 'next/link';
import { CanvasScene } from './CanvasScene.tsx';
import { SECTION, TEXT_LINK } from './Section.tsx';

interface Tool {
    readonly name: string;
    readonly href: string;
    readonly text: string;

    /* What an agent calls for it. */
    readonly calls: readonly string[];
}

const TOOLS: readonly Tool[] = [
    { name: 'Browser', href: 'browsers-and-devices', text: 'A web page beside the chat, such as your dev server.', calls: ['browser_go', 'browser_shot'] },
    { name: 'Simulators', href: 'browsers-and-devices', text: 'iOS simulators and Android emulators, live.', calls: ['device_input', 'device_shot'] },
    { name: 'Databases', href: 'databases', text: 'Browse, edit and query SQLite, MySQL and MariaDB.', calls: ['database_tables', 'database_query'] },
    { name: 'Editor', href: 'files', text: "Language servers, with an agent's changes in the code.", calls: ['language_lookup', 'language_problems'] },
    { name: 'Git', href: 'git', text: 'Each changed file carries the mark of the chat that wrote in it.', calls: ['change_list', 'ci_logs'] },
    { name: 'Drawings', href: 'drawings', text: 'Boxes and arrows an agent reads and draws.', calls: ['view_drawing', 'view_diagram'] },
    { name: 'Plans', href: 'plans-and-forks', text: 'A list of steps that you and the agent both edit.', calls: ['plan_new', 'plan_status'] },
    { name: 'Launches', href: 'launches', text: 'Dev servers and test suites, started with a key.', calls: ['launch_new', 'launch_read'] },
    { name: 'Routines', href: 'routines', text: 'An agent, a command or a launch at a set time.', calls: ['routine_new', 'routine_run'] },
    { name: 'Browsers for agents', href: 'agent-browsers', text: 'An agent tries its work in browsers of its own while you watch.', calls: ['browser_run'] },
    { name: 'Mac apps', href: 'computer-use', text: 'An agent works in an app with a cursor of its own.', calls: ['computer_open', 'computer_act'] }
];

/** What else the window holds, each with the tools an agent gets for it, and a canvas to lay it out on. */
export function Toolbox() {
    return (
        <div className="border-y border-border bg-surface/60">
            <section className={SECTION}>
                <div className="grid gap-x-16 gap-y-12 lg:grid-cols-[minmax(0,1fr)_minmax(0,1.5fr)]">
                    {/* Stays beside the list, which is longer than a screen. */}
                    <div className="self-start lg:sticky lg:top-28">
                        <h2 className="font-display text-[36px] leading-[1.06] font-medium tracking-[-0.038em] sm:text-[48px]">
                            Browser, databases and Git in the same window
                        </h2>
                        <p className="mt-6 max-w-[44ch] text-[17px] leading-relaxed text-text-muted">
                            You open them beside your chats. Your agents get tools for them too, named with each one, so you both work on the same page, table
                            or plan.
                        </p>
                    </div>
                    <ul className="border-b border-border">
                        {TOOLS.map(({ name, href, text, calls }) => (
                            <li key={name} className="grid gap-x-6 gap-y-1 border-t border-border py-5 sm:grid-cols-[minmax(0,1fr)_auto]">
                                <Link
                                    href={`/docs/guide/${href}`}
                                    className="w-fit text-[18px] font-medium tracking-[-0.015em] text-text underline-offset-4 hover:underline"
                                >
                                    {name}
                                </Link>
                                <code className="order-last flex flex-wrap gap-x-3 font-mono text-[14px] leading-6 text-text-muted sm:order-none sm:row-span-2 sm:flex-col sm:text-right">
                                    {calls.map((call) => (
                                        <span key={call}>{call}</span>
                                    ))}
                                </code>
                                <p className="text-[15px] leading-6 text-text-muted">{text}</p>
                            </li>
                        ))}
                    </ul>
                </div>
                <div className="mt-16 grid items-center gap-x-14 gap-y-8 sm:mt-24 lg:grid-cols-[minmax(0,2fr)_minmax(0,1fr)]">
                    <CanvasScene />
                    <div>
                        <h3 className="font-display text-[28px] leading-[1.1] font-medium tracking-[-0.03em] sm:text-[34px]">A canvas for related work</h3>
                        <p className="mt-4 max-w-[46ch] text-[16px] leading-relaxed text-text-muted">
                            On a canvas, chats, terminals and notes about one thing stand together. Draw a line from a note to a chat and the agent can read it.{' '}
                            <Link href="/docs/guide/canvas" className={TEXT_LINK}>
                                Working on a canvas
                            </Link>
                        </p>
                    </div>
                </div>
                <p className="mt-14 text-[16px] text-text-muted">
                    The{' '}
                    <Link href="/docs/guide" className={TEXT_LINK}>
                        guide
                    </Link>{' '}
                    has a page on each, and on voice, tunnels and extensions.
                </p>
            </section>
        </div>
    );
}
