'use client';

import { ApprovalCard, AssistantText, Composer, ToolRow, TurnHeader, UserBubble } from '../app/chat.tsx';
import { CellToolbar } from '../app/chrome.tsx';
import { IPhone, PhoneInbox } from '../app/iphone.tsx';
import { Reveal } from '../app/primitives.tsx';
import { useNarrow } from '../film/narrow.ts';
import { useTicks, useTimeline } from '../film/playback.ts';
import { Stage } from '../film/Stage.tsx';

// work, ask on both, press Allow on the phone, run, done, ask again (held)
const STEPS = [1800, 4200, 700, 2200, 2600, 5000] as const;

const PHONE_SCALE = 0.85;

/** One approval in two places: in the chat on the desk and on the iPhone, answered on the phone. */
export function ControlScene() {
    return (
        <Stage
            width={1240}
            height={800}
            crop={{ x: 834, y: 0, w: 406, h: 800 }}
            label="A chat asks to run bun run db:migrate, with Deny and Allow in its composer. The Inbox on an iPhone 18 Pro shows the same request. The person taps Allow on the phone, and the chat goes on."
        >
            <Scene />
        </Stage>
    );
}

function Scene() {
    const step = useTimeline(STEPS);
    const narrow = useNarrow();
    const minutes = useTicks(0, 4000);
    const command = step >= 5 ? 'git push origin saved-carts' : 'bun run db:migrate';
    const waiting = step === 1 || step === 2 || step === 5;
    const request = waiting ? { title: 'Empty carts after login', command, time: 'now' } : null;

    return (
        <div className="absolute inset-0">
            {!narrow && (
                <div className="absolute top-[70px] left-0 flex h-[660px] w-[900px] flex-col overflow-hidden rounded-[12px] border border-border bg-surface">
                    <CellToolbar icon="claude" name="Empty carts after login" focused />
                    <div className="flex min-h-0 w-[850px] grow flex-col gap-4 overflow-hidden px-16 pt-6">
                        <UserBubble>Move the carts we have now to the new table too.</UserBubble>
                        <TurnHeader
                            seconds={waiting ? 3 : 30 + step * 6}
                            state={waiting ? 'waiting' : 'working'}
                            counts={step === 0 ? '1 step' : step === 5 ? '3 steps' : '2 steps'}
                        />
                        <ToolRow tool="edit" detail="db/migrations/014_saved_carts.sql" changed={{ added: 31, removed: 0 }} />
                        <AssistantText
                            shown
                            text="The migration copies every cart that is not empty. It changes the local database, so I need your go-ahead."
                        />
                        <div className="empty:hidden">
                            <Reveal shown={step >= 1}>
                                <ToolRow tool="bash" detail="bun run db:migrate" live={step === 3} waiting={step === 1 || step === 2} />
                            </Reveal>
                        </div>
                        <AssistantText shown={step >= 4} text="All carts are in the new table. The branch is ready to push." />
                        <div className="empty:hidden">
                            <Reveal shown={step === 5}>
                                <ToolRow tool="bash" detail="git push origin saved-carts" waiting />
                            </Reveal>
                        </div>
                    </div>
                    <div className="w-[850px] px-14 pt-2 pb-5">
                        <Composer working prompt={waiting && <ApprovalCard cwd="~/acme-web" command={command} />} />
                    </div>
                </div>
            )}
            <div className="absolute top-[14px] left-[853px] origin-top-left" style={{ transform: `scale(${PHONE_SCALE})` }}>
                <IPhone>
                    <PhoneInbox
                        request={request}
                        pressed={step === 2}
                        working={[
                            ...(waiting ? [] : [{ cli: 'claude', title: 'Empty carts after login', line: 'bun run db:migrate', time: '1m' } as const]),
                            { cli: 'codex', title: 'Slow product search', line: 'Edit src/search.ts', time: `${6 + minutes}m` },
                            { cli: 'codex', title: 'Shipping estimates', line: 'bun test src/shipping', time: `${2 + minutes}m` }
                        ]}
                    />
                </IPhone>
            </div>
        </div>
    );
}
