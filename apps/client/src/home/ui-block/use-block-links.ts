import { UI_HOST_LIMITS, uiInputValues, type UiBlock, type UiState } from '@adecore/intelligent-ui';
import { uiLinkTargets, type UiLinkTarget } from '@adecore/intelligent-ui/links';
import { useEffect, useRef, useState } from 'react';
import type { UiBlockLink, UiBlockPort, UiInputs, UiReads } from './port';

const SETTLE_MS = 300;
/* The link was asked for by a reading the host replaced since; the next one asks again. */
const STALE_READ = 'stale-read';
const UNCHECKED: UiBlockLink = { state: 'plain', code: 'link-unchecked' };

interface Checked<Link> {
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

/* Asks the host about every link of a block, again only for a link whose target moved. */
export function useBlockLinks<Link extends UiBlockLink>(
    block: UiBlock,
    state: UiState,
    port: UiBlockPort<Link>,
    reads: UiReads
): { link(target: UiLinkTarget): UiBlockLink; open(target: UiLinkTarget): void } {
    const [checked, setChecked] = useState<Record<string, Checked<Link>>>({});
    const latest = useRef({ port, reads });
    const asked = useRef(new Map<string, string>());
    const targets = targetsOf(block, state);
    const signature = JSON.stringify(targets);
    const inputs = JSON.stringify(uiInputValues(block, state));
    const readings = JSON.stringify(reads);

    useEffect(() => {
        latest.current = { port, reads };
    }, [port, reads]);

    useEffect(() => {
        const known = asked.current;

        return () => known.clear();
    }, [block.id, block.revision]);

    useEffect(() => {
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

                if (link === null) {
                    failed = true;
                } else if (link.code !== STALE_READ) {
                    asked.current.set(nodeId, target);
                    setChecked((before) => ({ ...before, [nodeId]: { target, link } }));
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
    }, [block.id, block.revision, signature, inputs, readings]);

    const find = (target: UiLinkTarget): Link | null => {
        const wanted = JSON.stringify(target);
        const nodeId = Object.keys(targets).find((id) => JSON.stringify(targets[id]) === wanted);
        const entry = nodeId === undefined ? undefined : checked[nodeId];

        return entry?.target === wanted ? entry.link : null;
    };

    return {
        link: (target) => find(target) ?? UNCHECKED,
        open: (target) => {
            const link = find(target);

            if (link?.state === 'chip') {
                port.openLink(link);
            }
        }
    };
}
