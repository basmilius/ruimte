import { UI_HOST_LIMITS, uiInputValues, type UiBlock, type UiState } from '@adecore/intelligent-ui';
import { uiLinkTargets, type UiLinkTarget } from '@adecore/intelligent-ui/links';
import { useEffect, useRef, useState } from 'react';
import type { UiBlockLink, UiBlockPort, UiInputs, UiReads } from './port';

const SETTLE_MS = 300;
/* The link was asked for by a reading the host replaced since, so it was not checked. */
const STALE_READ = 'stale-read';
/* Refusals a project that opens or a switch in the settings takes away, so they hold only until the next reading. */
const PASSING = new Set(['project-not-open', 'projects-not-reachable', 'target-unavailable', 'read-failed']);
const UNCHECKED: UiBlockLink = { state: 'plain', code: 'link-unchecked' };

interface Checked<Link> {
    /* The revision of the block the host was asked about. */
    revision: string | undefined;
    target: string;
    link: Link;
}

/* The targets as the block stands, or none where one cannot be worked out yet. */
function targetsOf(block: UiBlock, state: UiState): Record<string, UiLinkTarget> {
    if (!block.complete) {
        return {};
    }

    const scope = state.scope();
    const values = Object.fromEntries(Object.keys(block.queries).flatMap((name) => (Object.hasOwn(scope, name) ? [[name, scope[name]]] : [])));

    try {
        return uiLinkTargets(block, uiInputValues(block, state), values);
    } catch {
        return {};
    }
}

interface BlockLinksOptions<Link extends UiBlockLink> {
    block: UiBlock;
    state: UiState;
    port: UiBlockPort<Link>;
    reads: UiReads;
    /*
     * Whether what a node shows is from `reads`. Right after an input changed the rows of before are still on
     * screen, and the host would take a link in one for the row that now has its place.
     */
    settled(nodeId: string): boolean;
    /* Whether the host can be asked now. */
    online: boolean;
    /* The host said `reads` no longer hold. */
    onStale(): void;
}

interface BlockLinks {
    link(target: UiLinkTarget): UiBlockLink;
    open(target: UiLinkTarget): void;
}

/*
 * Asks the host about every link of a block, again for a link whose target moved, and about all of them once it can
 * be asked again. A press asks once more, since what a link leads to may be closed or gone by then.
 */
export function useBlockLinks<Link extends UiBlockLink>({ block, state, port, reads, settled, online, onStale }: BlockLinksOptions<Link>): BlockLinks {
    // The state changes in place; compiled, the targets and inputs of the first render would stay.
    'use no memo';
    const { revision } = block;
    const [checked, setChecked] = useState<Record<string, Checked<Link>>>({});
    const latest = useRef({ port, reads });
    const asked = useRef(new Map<string, string>());
    const shown = useRef(false);
    const targets = Object.fromEntries(Object.entries(targetsOf(block, state)).filter(([nodeId]) => settled(nodeId)));
    const signature = JSON.stringify(targets);
    const inputs = JSON.stringify(uiInputValues(block, state));
    const readings = JSON.stringify(reads);

    useEffect(() => {
        latest.current = { port, reads };
    }, [port, reads]);

    // Where a press leads is asked first, and whoever left meanwhile is not taken there.
    useEffect(() => {
        shown.current = true;

        return () => {
            shown.current = false;
        };
    }, []);

    useEffect(() => {
        const known = asked.current;

        return () => known.clear();
    }, [block.id, revision, online]);

    useEffect(() => {
        if (!online) {
            return;
        }

        let stopped = false;

        const check = async (): Promise<void> => {
            const moved = Object.entries(JSON.parse(signature) as Record<string, UiLinkTarget>)
                .slice(0, UI_HOST_LIMITS.links)
                .map(([nodeId, target]) => ({ nodeId, target: JSON.stringify(target) }))
                .filter(({ nodeId, target }) => asked.current.get(nodeId) !== target);

            let failed = false;

            for (const { nodeId, target } of moved) {
                const link = await latest.current.port.link(nodeId, JSON.parse(inputs) as UiInputs, latest.current.reads).catch(() => null);

                if (stopped) {
                    return;
                }

                if (link === null || link.code === STALE_READ) {
                    failed = true;
                } else {
                    if (!PASSING.has(link.code ?? '')) {
                        asked.current.set(nodeId, target);
                    }

                    setChecked((before) => ({ ...before, [nodeId]: { revision, target, link } }));
                }
            }

            // A failed check says nothing about its link, and in a block that stands still nothing else asks again.
            if (failed) {
                timer = setTimeout(() => void check(), UI_HOST_LIMITS.refreshMilliseconds);
            }
        };

        let timer = setTimeout(() => void check(), asked.current.size === 0 ? 0 : SETTLE_MS);

        return () => {
            stopped = true;
            clearTimeout(timer);
        };
    }, [block.id, revision, signature, inputs, readings, online]);

    const nodeOf = (wanted: string): string | undefined => Object.keys(targets).find((id) => JSON.stringify(targets[id]) === wanted);

    const openNow = async (target: UiLinkTarget): Promise<void> => {
        const wanted = JSON.stringify(target);
        const nodeId = nodeOf(wanted);

        if (nodeId === undefined) {
            return;
        }

        try {
            const link = await port.link(nodeId, JSON.parse(inputs) as UiInputs, reads);

            if (!shown.current) {
                return;
            }

            if (link.code === STALE_READ) {
                onStale();
                port.linkFailed(link.reason);

                return;
            }

            setChecked((before) => ({ ...before, [nodeId]: { revision, target: wanted, link } }));

            if (PASSING.has(link.code ?? '')) {
                asked.current.delete(nodeId);
            }

            if (link.state === 'chip') {
                port.openLink(link);
            } else {
                port.linkFailed(link.reason);
            }
        } catch (e) {
            if (shown.current) {
                port.linkFailed(e);
            }
        }
    };

    return {
        link: (target) => {
            const wanted = JSON.stringify(target);
            const nodeId = nodeOf(wanted);
            const entry = nodeId === undefined ? undefined : checked[nodeId];

            return entry?.target === wanted && entry.revision === revision ? entry.link : UNCHECKED;
        },
        open: (target) => void openNow(target)
    };
}
