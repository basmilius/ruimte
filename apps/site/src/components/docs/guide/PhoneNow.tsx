'use client';

import { IPHONE } from '../../app/iphone-size.ts';
import { IPhone, PhoneInbox } from '../../app/iphone.tsx';
import { AppIcon } from '../../AppIcon.tsx';
import { Stage } from '../../film/Stage.tsx';

const WIDTH = 940;

/** The iPhone app: its Inbox with a waiting chat, and beside it the lock screen with the notification of that chat. */
export function PhoneNow() {
    return (
        <Stage
            width={WIDTH}
            height={IPHONE.h + 24}
            label="Two iPhones. One shows the Inbox: under Needs you, the chat Saved carts asks to run bun test, with Deny, Reply, Open and Allow on its card; under Working, two other chats; the tabs and the search button at the bottom. The other shows the lock screen with a notification from Ruimte: Saved carts, Run bun test."
        >
            <div className="absolute inset-0 flex justify-around pt-3">
                <IPhone>
                    <PhoneInbox
                        request={{ title: 'Saved carts', command: 'bun test', time: '3m' }}
                        working={[
                            { cli: 'claude', title: 'Checkout speed', line: 'Edit src/checkout.ts', time: '6m' },
                            { cli: 'codex', title: 'Full test suite', line: 'bun run test', time: '2m' }
                        ]}
                    />
                </IPhone>
                <IPhone>
                    <div className="absolute inset-0 bg-bg text-text">
                        <div className="flex flex-col items-center pt-[88px]">
                            <span className="text-[20px] font-medium text-text-muted">Monday 2 November</span>
                            <span className="text-[96px] leading-none font-semibold tracking-tight">9:41</span>
                        </div>
                        <div className="mx-4 mt-14 flex items-center gap-3 rounded-[24px] border border-white/8 bg-[#1e1e22] p-4">
                            <AppIcon size={40} className="rounded-[10px]" />
                            <span className="flex min-w-0 grow flex-col text-[15px] leading-5">
                                <span className="flex items-baseline justify-between">
                                    <span className="font-semibold">Saved carts</span>
                                    <span className="text-[13px] text-text-muted">now</span>
                                </span>
                                <span>Run bun test</span>
                            </span>
                        </div>
                    </div>
                </IPhone>
            </div>
        </Stage>
    );
}
