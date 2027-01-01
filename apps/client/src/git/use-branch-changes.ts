import {
    HostStateSchema,
    HostUnreachableReasonSchema,
    type FromMachine,
    type HostBranchChange,
    type HostBranchesResult,
    type HostUnreachableReason
} from '@ruimte/contracts';
import { useEffect, useRef, useState } from 'react';
import { useEndpointId } from '@/state/current-endpoint';
import { knownWord } from '@/transport-api/known-word';
import { TransportError } from '@/transport-api/transport';
import { useMachineAnswers } from '@/transport/features';
import { useTransportStatus } from '@/transport/status';
import { useTransport } from '@/workspace/context';

// Every client on the machine shares an answer for half a minute, so asking more often shows nothing newer.
const ASK_AGAIN_MS = 60_000;
// The most folders one request takes.
const FOLDERS_MAX = 200;

/* A checkout with the branch it has out, null where that is none or not known yet. */
export interface ShownCheckout {
    readonly cwd: string;
    readonly branch: string | null;
}

export interface BranchChanges {
    /* The pull request of the branch a folder has out, null while there is none to show. */
    of(checkout: ShownCheckout): HostBranchChange | null;
    readonly unreachable: HostUnreachableReason | null;
    /* `retry` asks a host again that was out of reach a moment ago. */
    ask(retry: boolean): void;
}

interface Held {
    readonly endpointId: string;
    readonly byCheckout: Readonly<Record<string, HostBranchChange>>;
    readonly unreachable: HostUnreachableReason | null;
}

const BLANK: Omit<Held, 'endpointId'> = { byCheckout: {}, unreachable: null };

/* A pull request in a state this version cannot name stays out, since nothing true could be said about it. */
function readable(change: FromMachine<HostBranchChange>): HostBranchChange | undefined {
    const state = knownWord(HostStateSchema.options, change.state);

    return state === null ? undefined : { ...change, state };
}

/* A branch belongs to the key, so a pull request never stands beside another branch checked out since. */
function checkoutKey({ cwd, branch }: ShownCheckout): string {
    return `${cwd}\n${branch ?? ''}`;
}

/*
 * The pull requests of the checkouts on screen, read in one request for all of them. It asks only while the window is
 * visible, and a machine that cannot answer is never asked.
 */
export function useBranchChanges(shown: readonly ShownCheckout[]): BranchChanges {
    const endpointId = useEndpointId();
    const transport = useTransport();
    const answers = useMachineAnswers(endpointId, 'host.branches');
    const connected = useTransportStatus() === 'open';
    const [held, setHeld] = useState<Held>({ endpointId, ...BLANK });
    const askRef = useRef<((retry: boolean) => void) | null>(null);
    const asked = JSON.stringify(
        shown
            .filter((checkout) => checkout.branch !== null)
            .slice(0, FOLDERS_MAX)
            .map(({ cwd, branch }) => [cwd, branch])
    );

    useEffect(() => {
        const checkouts = (JSON.parse(asked) as [string, string][]).map(([cwd, branch]) => ({ cwd, branch }));

        if (!answers || !connected || checkouts.length === 0) {
            return;
        }

        let stopped = false;
        let timer = 0;

        const settle = ({ branches, unreachable }: FromMachine<HostBranchesResult>): void => {
            const changes = new Map(branches.map(({ cwd, change }) => [cwd, change && readable(change)]));

            setHeld((last) => {
                const byCheckout = { ...(last.endpointId === endpointId ? last.byCheckout : {}) };

                for (const checkout of checkouts) {
                    const change = changes.get(checkout.cwd);

                    if (change !== undefined) {
                        byCheckout[checkoutKey(checkout)] = change;
                    } else if (unreachable === undefined) {
                        delete byCheckout[checkoutKey(checkout)];
                    }
                }

                const reason = unreachable === undefined ? null : (knownWord(HostUnreachableReasonSchema.options, unreachable) ?? 'gh-failed');

                return { endpointId, byCheckout, unreachable: reason };
            });
        };

        const ask = (retry: boolean): void => {
            window.clearTimeout(timer);
            timer = window.setTimeout(tick, ASK_AGAIN_MS);
            transport.request('host.branches', { cwds: checkouts.map(({ cwd }) => cwd), ...(retry ? { retry } : {}) }).then(
                (result) => {
                    if (!stopped) {
                        settle(result);
                    }
                },
                (error: unknown) => {
                    // A link that dropped says nothing about the host, and what was read before stays.
                    if (!stopped && error instanceof TransportError && error.code === 'gh-failed') {
                        settle({ branches: [], unreachable: 'gh-failed' });
                    }
                }
            );
        };

        function tick(): void {
            if (document.visibilityState === 'visible') {
                ask(false);
            }
        }

        askRef.current = ask;
        tick();
        document.addEventListener('visibilitychange', tick);

        return () => {
            stopped = true;
            askRef.current = null;
            window.clearTimeout(timer);
            document.removeEventListener('visibilitychange', tick);
        };
    }, [transport, endpointId, answers, connected, asked]);

    const known = answers && held.endpointId === endpointId ? held : BLANK;

    return {
        of: (checkout) => known.byCheckout[checkoutKey(checkout)] ?? null,
        unreachable: known.unreachable,
        ask: (retry) => askRef.current?.(retry)
    };
}
