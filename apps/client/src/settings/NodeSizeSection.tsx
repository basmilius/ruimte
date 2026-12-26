import { Button, DisabledReason, Field, Input } from '@adecore/ui';
import { formatNumber, useFormatLocale } from '@adecore/ui/format';
import { SettingsRow, TopIcon } from '@adecore/ui/settings';
import { NODE_SIZE, NODE_SIZE_MAX, NODE_SIZE_MIN, NodeKindSchema, type NodeKind, type NodeSize } from '@ruimte/contracts';
import { useRef, useState, type KeyboardEvent } from 'react';
import { useTranslation } from 'react-i18next';
import { formatNodeSize, setDefaultSize } from '@/canvas/default-size';
import { usePickedMachine } from '@/machines/picked-machine';
import { SettingsSection } from '@/machines/SettingsSection';
import { readNodeSide, storedNodeSize, type NodeSide } from '@/settings/node-size-fields';
import type { Endpoint } from '@/state/endpoints';
import { useServers } from '@/state/server';
import { NODE_KIND_ICONS } from '@/surface/canvas/node-icons';
import { useEndpointConnection } from '@/transport/status';

/* The search lands on the first row. */
const SEARCH_ID = 'views.nodeSizes';

const SIDES: readonly NodeSide[] = ['w', 'h'];

function nextOf(pending: Partial<Record<NodeSide, string>>): { side: NodeSide; draft: string } | undefined {
    const side = SIDES.find((candidate) => pending[candidate] !== undefined);

    return side === undefined ? undefined : { side, draft: pending[side]! };
}

interface NodeSizeRowProps {
    endpoint: Endpoint;
    kind: NodeKind;
    custom: NodeSize | undefined;
    connected: boolean;
    searchId?: string;
}

function NodeSizeRow({ endpoint, kind, custom, connected, searchId }: NodeSizeRowProps) {
    const { t } = useTranslation('settings');
    const [drafts, setDrafts] = useState<Partial<Record<NodeSide, string>>>({});
    const [resetting, setResetting] = useState(false);
    // The drafts the machine has yet to answer for, one save at a time since each sends both sides. Enter saves, and the
    // blur after it finds its draft here already.
    const pending = useRef<Partial<Record<NodeSide, string>>>({});
    const saving = useRef(false);
    const name = t(`shell:nodeKinds.${kind}`);
    const builtIn = NODE_SIZE[kind];
    const current = custom ?? builtIn;

    const problemOf = (side: NodeSide) => {
        const draft = drafts[side];
        if (draft === undefined) {
            return null;
        }
        const reading = readNodeSide(draft, side);
        return reading.ok ? null : reading.problem;
    };
    const wrongSide = SIDES.find((side) => problemOf(side) !== null);
    const error =
        wrongSide === undefined
            ? null
            : t(`views.nodeSizes.${problemOf(wrongSide)!}`, {
                  side: t(wrongSide === 'w' ? 'views.nodeSizes.width' : 'views.nodeSizes.height'),
                  min: formatNumber(NODE_SIZE_MIN[wrongSide]),
                  max: formatNumber(NODE_SIZE_MAX)
              });

    const forget = (side: NodeSide): void => {
        delete pending.current[side];
        setDrafts(({ [side]: _gone, ...rest }) => rest);
    };

    const send = async (side: NodeSide, draft: string): Promise<void> => {
        const reading = readNodeSide(draft, side);
        // Read as each save starts, since the one before it may have changed the other side.
        const stored = useServers.getState().byEndpoint[endpoint.id]?.nodeSizes?.[kind] ?? builtIn;
        if (reading.ok && reading.value !== stored[side]) {
            await setDefaultSize(endpoint.id, kind, storedNodeSize(kind, { ...stored, [side]: reading.value }));
        }
        if (pending.current[side] === draft) {
            delete pending.current[side];
        }
        // A draft typed meanwhile stays, to be saved when the person leaves its field.
        setDrafts((before) => {
            const { [side]: held, ...rest } = before;
            return held === draft ? rest : before;
        });
    };

    const save = async (side: NodeSide): Promise<void> => {
        const draft = drafts[side];
        if (draft === undefined || !readNodeSide(draft, side).ok) {
            return;
        }
        pending.current[side] = draft;
        if (saving.current) {
            return;
        }
        saving.current = true;
        for (let next = nextOf(pending.current); next !== undefined; next = nextOf(pending.current)) {
            await send(next.side, next.draft);
        }
        saving.current = false;
    };

    const leave = (side: NodeSide): void => {
        if (problemOf(side) !== null) {
            forget(side);
            return;
        }
        void save(side);
    };

    const onKeyDown = (side: NodeSide, event: KeyboardEvent<HTMLInputElement>): void => {
        if (event.key === 'Enter') {
            event.preventDefault();
            void save(side);
        }
        // Escape takes back a change first; the dialog only closes from a field that holds none.
        if (event.key === 'Escape' && drafts[side] !== undefined) {
            event.stopPropagation();
            forget(side);
        }
    };

    const reset = async (): Promise<void> => {
        setResetting(true);
        pending.current = {};
        setDrafts({});
        try {
            await setDefaultSize(endpoint.id, kind, null);
        } finally {
            setResetting(false);
        }
    };

    const field = (side: NodeSide) => (
        <Input
            className="w-18 text-right tabular-nums"
            inputMode="numeric"
            autoComplete="off"
            spellCheck={false}
            aria-label={t(side === 'w' ? 'views.nodeSizes.widthLabel' : 'views.nodeSizes.heightLabel', { kind: name, machine: endpoint.label })}
            aria-invalid={problemOf(side) !== null || undefined}
            disabled={!connected}
            value={drafts[side] ?? String(current[side])}
            onChange={(event) => setDrafts((before) => ({ ...before, [side]: event.target.value }))}
            onBlur={() => leave(side)}
            onKeyDown={(event) => onKeyDown(side, event)}
        />
    );

    return (
        <SettingsRow
            searchId={searchId}
            leading={<TopIcon icon={NODE_KIND_ICONS[kind]} size={20} className="text-text-muted" />}
            label={name}
            description={custom === undefined ? t('views.nodeSizes.builtIn') : t('views.nodeSizes.custom', { builtIn: formatNodeSize(builtIn) })}
            control={
                <DisabledReason reason={connected ? null : t('machine.notAnswering')}>
                    <div className="flex items-start gap-2">
                        {custom !== undefined && (
                            <Button
                                disabled={resetting || !connected}
                                aria-label={t('views.nodeSizes.resetLabel', { kind: name, machine: endpoint.label })}
                                onClick={() => void reset()}
                            >
                                {t('views.nodeSizes.reset')}
                            </Button>
                        )}
                        <Field group error={error}>
                            <div className="flex items-center gap-1.5">
                                {field('w')}
                                <span aria-hidden className="text-sm text-text-muted">
                                    ×
                                </span>
                                {field('h')}
                            </div>
                        </Field>
                    </div>
                </DisabledReason>
            }
        />
    );
}

export function NodeSizeSection() {
    const { t } = useTranslation('settings');
    useFormatLocale();
    const endpoint = usePickedMachine();
    // Nothing here holds a link, so the section reads what the machine last said.
    const sizes = useServers((s) => (endpoint === null ? undefined : s.byEndpoint[endpoint.id]?.nodeSizes));
    const connection = useEndpointConnection(endpoint?.id ?? '');

    if (endpoint === null) {
        return null;
    }

    return (
        <SettingsSection title={t('views.nodeSizes.title')} description={t('views.nodeSizes.description')} scope="machine" machine="picked">
            {/* The section stays, so its picker can go back to a machine that did answer. */}
            {sizes === undefined && <SettingsRow searchId={SEARCH_ID} muted label={t('views.nodeSizes.unknown', { machine: endpoint.label })} />}
            {sizes !== undefined &&
                NodeKindSchema.options.map((kind, index) => (
                    <NodeSizeRow
                        key={`${endpoint.id}:${kind}`}
                        endpoint={endpoint}
                        kind={kind}
                        custom={sizes[kind]}
                        connected={connection.status === 'open'}
                        searchId={index === 0 ? SEARCH_ID : undefined}
                    />
                ))}
        </SettingsSection>
    );
}
