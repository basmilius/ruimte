import type { ComputerFrame, ComputerPicture } from '@ruimte/contracts';
import { useEffect, useState } from 'react';
import { transportFor } from '@/transport';
import { orNull } from '@/transport-api/transport';

/* At most five pictures a second, which shows typing as it happens. */
const PACE_MS = 200;
/* How soon to ask again while there is nothing to see. */
const QUIET_MS = 1_000;

/* The frame to show after `next`: a picture that did not change keeps its bytes, and a locked Mac the last one from before. */
export function followFrame(before: ComputerFrame | null, next: ComputerFrame): ComputerFrame {
    const { picture } = next;

    if (picture === null) {
        return next.locked ? { locked: true, picture: before?.picture ?? null } : next;
    }

    const shown: ComputerPicture = picture.image === null ? { ...picture, image: before?.picture?.image ?? null } : picture;
    const same = before?.locked === false && JSON.stringify({ ...before.picture, image: null }) === JSON.stringify({ ...shown, image: null });

    return same ? before : { locked: false, picture: shown };
}

/*
 * The window the agent of a chat works in, `width` pixels wide, for as long as somebody can see it. Each
 * picture is asked for after the last one came, so a slow connection gets fewer and never a queue of them.
 */
export function useComputerFrame(endpointId: string, nodeId: string, width: number, watching: boolean): ComputerFrame | null {
    const [frame, setFrame] = useState<ComputerFrame | null>(null);

    useEffect(() => {
        const transport = transportFor(endpointId);

        if (!watching || width === 0 || transport === null) {
            return;
        }

        let over = false;
        let timer = 0;
        let since: string | undefined;

        const look = async (): Promise<void> => {
            const asked = performance.now();
            const answer =
                document.visibilityState === 'hidden'
                    ? null
                    : await orNull('computer.frame', transport.request('computer.frame', { nodeId, width, ...(since === undefined ? {} : { since }) }));

            if (over) {
                return;
            }

            since = answer?.picture?.stamp;

            if (answer !== null) {
                setFrame((before) => followFrame(before, answer));
            }

            timer = window.setTimeout(() => void look(), since === undefined ? QUIET_MS : Math.max(0, PACE_MS - (performance.now() - asked)));
        };

        void look();

        return () => {
            over = true;
            window.clearTimeout(timer);
        };
    }, [endpointId, nodeId, width, watching]);

    return frame;
}
