import type { ComputerFrame, ComputerPicture } from '@ruimte/contracts';
import { useEffect, useState } from 'react';
import { followWindow } from '@/computer/follow-window';
import { playsWindowVideo, WindowVideo } from '@/computer/window-video';
import { transportFor } from '@/transport';
import { useMachineAnswers } from '@/transport/features';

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

/* The window an agent works in: what is known of it, and its pixels as live video once those play. Without video they are in the frame. */
export interface WindowPicture {
    frame: ComputerFrame | null;
    video: WindowVideo | null;
}

/* The window the agent of a chat works in, `width` pixels wide, for as long as somebody can see it. */
export function useComputerFrame(endpointId: string, nodeId: string, width: number, watching: boolean): WindowPicture {
    const [frame, setFrame] = useState<ComputerFrame | null>(null);
    const [video, setVideo] = useState<WindowVideo | null>(null);
    const films = useMachineAnswers(endpointId, 'computer.watch');

    useEffect(() => {
        const transport = transportFor(endpointId);

        if (!watching || width === 0 || transport === null) {
            return;
        }

        const leaving = new AbortController();

        const follow = async (): Promise<void> => {
            const plays = films && transport.onLiveFrame !== undefined && (await playsWindowVideo());

            await followWindow({
                transport,
                nodeId,
                width,
                signal: leaving.signal,
                // The picture before the video stays until the first frame is there.
                player: plays ? (failed) => new WindowVideo(setVideo, failed) : null,
                onFrame: (next) => setFrame((before) => followFrame(before, next)),
                onPictures: () => setVideo(null)
            });
        };

        void follow();

        return () => leaving.abort();
    }, [endpointId, nodeId, width, watching, films]);

    return { frame, video };
}
