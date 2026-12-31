import { Icon } from '@adecore/ui';
import clsx from 'clsx';
import { Globe } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { followPage } from '@/browser-runs/follow-page';
import { lastFrame, rememberFrame } from '@/browser-runs/last-frames';
import { pageKey } from '@/browser-runs/run';
import { transportFor } from '@/transport';
import { FramePainter } from '@/transport/live-stream';

interface PagePictureProps {
    endpointId: string;
    /* The run of calls the page belongs to, whose last picture stays once the browser is gone. */
    run: string;
    sessionId: string | null;
    page: string;
    /* How wide the machine makes the picture, at most. */
    width: number;
    watching: boolean;
    /* The large picture is open over this one, which catches up with it afterwards. */
    covered?: boolean;
    /* The picture may grow to its own size and no further, for a dialog; a tile fits it to its height. */
    large?: boolean;
    className: string;
}

/* One page of an agent's browser: live while it is watched, then as it last looked, and an icon where no picture ever came. */
export function PagePicture({ endpointId, run, sessionId, page, width, watching, covered = false, large = false, className }: PagePictureProps) {
    const canvas = useRef<HTMLCanvasElement>(null);
    const [drawn, setDrawn] = useState(false);

    useEffect(() => {
        const painter = new FramePainter({
            canvas,
            painted: () => setDrawn(true),
            failed: (message) => console.debug('[browser-runs] a picture could not be read', message),
            undrawable: () => 'unreadable picture'
        });
        const key = pageKey({ sessionId, id: page });
        const last = lastFrame(run, key);

        if (last !== null && !covered) {
            painter.push(last);
        }

        const transport = watching && sessionId !== null ? transportFor(endpointId) : null;
        const leaving = new AbortController();

        if (transport !== null && sessionId !== null) {
            void followPage({
                transport,
                sessionId,
                page,
                width,
                signal: leaving.signal,
                onFrame: (frame) => {
                    rememberFrame(run, key, frame);
                    painter.push(frame);
                }
            });
        }

        return () => {
            leaving.abort();
            painter.close();
        };
    }, [endpointId, run, sessionId, page, width, watching, covered]);

    return (
        <span className={clsx('relative grid min-h-0 min-w-0 place-items-center overflow-hidden bg-surface-sunken', className)}>
            <canvas
                ref={canvas}
                aria-hidden
                className={clsx('absolute inset-0 size-full', large ? 'object-scale-down' : 'object-contain', !drawn && 'invisible')}
            />
            {!drawn && <Icon icon={Globe} size={large ? 28 : 20} className="text-text-faint" />}
        </span>
    );
}
