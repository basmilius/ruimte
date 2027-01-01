import { canvas, useLocale, type NodeInfo } from '@ruimte/extension/client';
import { Tooltip } from '@ruimte/extension/ui';
import clsx from 'clsx';
import { petLabel } from '../figure-support';
import { PET_WIDTH, type PetMood } from '../pet-state';
import { PET_HIT_HEIGHT, PET_HIT_TOP } from './placement';

/* What of a pet takes a press, which goes to its node: over its figure, never its bubble. */
export function PetButton({
    node,
    mood,
    blocked = false,
    passes = false
}: {
    node: NodeInfo;
    mood: PetMood;
    blocked?: boolean;

    /* Whether a press goes through to what lies under it; the keyboard still reaches it. */
    passes?: boolean;
}) {
    const { t } = useLocale();
    const label = petLabel(t, node, mood);

    return (
        <Tooltip label={label}>
            <button
                type="button"
                data-pet={node.id}
                data-pet-mood={mood}
                data-pet-blocked={blocked || undefined}
                aria-label={label}
                className={clsx(
                    'absolute left-0 cursor-pointer rounded-md outline-none focus-visible:ring-2 focus-visible:ring-accent',
                    passes ? 'pointer-events-none' : 'pointer-events-auto'
                )}
                style={{ top: PET_HIT_TOP, width: PET_WIDTH, height: PET_HIT_HEIGHT }}
                // The canvas under it would read a press on a pet as the start of a box or a pan.
                onPointerDown={(event) => event.stopPropagation()}
                onDoubleClick={(event) => event.stopPropagation()}
                onClick={(event) => {
                    event.stopPropagation();
                    canvas.reveal({ id: node.id });
                }}
            />
        </Tooltip>
    );
}
