import { expect, test } from 'bun:test';
import type { AgentKind } from '@ruimte/contracts';
import { refreshOnSignIn } from './sign-in-watch.ts';

test('checks the accounts again only when an agent names another sign-in than before', () => {
    const signIns = new Map<AgentKind, string>();
    let listener: (kind: AgentKind) => void = () => undefined;
    let refreshes = 0;

    const stop = refreshOnSignIn(
        {
            onChange: (heard) => {
                listener = heard;

                return () => {
                    listener = () => undefined;
                };
            },
            get: (kind) => ({ signInCommand: () => signIns.get(kind) })
        },
        () => refreshes++
    );

    // Its models changed, and it names no sign-in.
    listener('example');
    expect(refreshes).toBe(0);

    signIns.set('example', '/opt/example acp --login');
    listener('example');
    expect(refreshes).toBe(1);

    // Its models changed again.
    listener('example');
    expect(refreshes).toBe(1);

    signIns.delete('example');
    listener('example');
    expect(refreshes).toBe(2);

    stop();
    signIns.set('example', 'example login');
    listener('example');
    expect(refreshes).toBe(2);
});

test('a CLI that names no sign-in of its own never has the accounts checked', () => {
    let listener: (kind: AgentKind) => void = () => undefined;
    let refreshes = 0;

    refreshOnSignIn(
        {
            onChange: (heard) => {
                listener = heard;

                return () => undefined;
            },
            get: () => ({})
        },
        () => refreshes++
    );

    listener('claude');
    expect(refreshes).toBe(0);
});
