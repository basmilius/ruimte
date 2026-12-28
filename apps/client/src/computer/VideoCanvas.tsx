import { useEffect, useRef } from 'react';
import type { WindowVideo } from '@/computer/window-video';

export function VideoCanvas({ video, className }: { video: WindowVideo; className?: string }) {
    const canvas = useRef<HTMLCanvasElement>(null);

    useEffect(() => (canvas.current === null ? undefined : video.show(canvas.current)), [video]);

    return <canvas ref={canvas} className={className} aria-hidden />;
}
