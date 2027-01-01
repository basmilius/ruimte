import { Icon, useContentSize } from '@adecore/ui';
import type { ComputerPicture } from '@ruimte/contracts';
import clsx from 'clsx';
import { Lock } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { PictureCanvas } from '@/computer/PictureCanvas';
import { stageBox } from '@/computer/stage-layout';
import type { WindowPicture } from '@/computer/use-computer-frame';
import { VideoCanvas } from '@/computer/VideoCanvas';

const GLIDE = 'transition-[left,top] duration-200 ease-out motion-reduce:transition-none';

/* Room around a window at its full size, so its corners and its shadow show. */
const MARGIN = 12;

/* The agent's cursor over the picture, drawn apart from it so it stays sharp at any size. Its tip is the point. */
function StageCursor({ cursor }: { cursor: NonNullable<ComputerPicture['cursor']> }) {
    return (
        <span className={clsx('absolute text-media-handle-text', GLIDE)} style={{ left: `${cursor.x * 100}%`, top: `${cursor.y * 100}%` }}>
            <svg viewBox="0 0 24 24" width={20} height={20} className="absolute -top-[3px] -left-[3px] stroke-media-handle" aria-hidden>
                <path d="M4 3.5L20.5 10.5L13.5 13.5L10.5 20.5Z" fill="currentColor" strokeWidth={2} strokeLinejoin="round" />
            </svg>
            {cursor.state === 'think' && (
                <span className="absolute top-3 left-4 flex gap-0.5 rounded-full bg-status-running px-1 py-1">
                    {[0, 1, 2].map((i) => (
                        <span key={i} className="size-0.5 rounded-full bg-media-handle" />
                    ))}
                </span>
            )}
        </span>
    );
}

interface WindowStageProps {
    picture: WindowPicture;
    /* A picture beside words that already say how it stands, too small for a cursor and for words of its own. */
    small?: boolean;
    className: string;
}

/* The whole window an agent works in. The stage keeps its size whatever the window is. */
export function WindowStage({ picture: { frame, video }, small = false, className }: WindowStageProps) {
    const { t } = useTranslation('computer');
    const [measure, room] = useContentSize();
    const picture = frame?.picture ?? null;
    const look = clsx('size-full', !small && 'rounded-md shadow-float');
    const box = picture === null ? null : stageBox(room, picture, small ? 0 : MARGIN);

    return (
        <div ref={measure} className={clsx('relative overflow-hidden bg-surface-sunken', className)} role="img" aria-label={picture?.title ?? t('card.window')}>
            {picture !== null && box !== null && (video !== null || picture.image !== null) && (
                <div className={clsx('absolute', frame?.locked && 'opacity-40')} style={box}>
                    {video !== null ? (
                        <VideoCanvas video={video} className={look} />
                    ) : (
                        picture.image !== null && <PictureCanvas image={picture.image} type="image/jpeg" className={look} />
                    )}
                    {!small && picture.cursor !== null && !frame?.locked && <StageCursor cursor={picture.cursor} />}
                </div>
            )}
            {frame?.locked && (
                <div className="absolute inset-0 grid place-items-center p-4">
                    {small ? (
                        <Icon icon={Lock} size={16} className="text-text-muted" />
                    ) : (
                        <p className="flex max-w-72 items-start gap-2 rounded-lg border border-border bg-surface-raised bg-clip-padding px-3 py-2 text-xs text-text">
                            <Icon icon={Lock} size={14} className="mt-0.5 shrink-0 text-text-muted" />
                            {t('card.locked')}
                        </p>
                    )}
                </div>
            )}
            {!small && picture?.still === true && !frame?.locked && (
                <span className="absolute bottom-2 left-2 rounded-md border border-border bg-surface-raised bg-clip-padding px-2 py-0.5 text-2xs text-text-muted">
                    {t('card.still')}
                </span>
            )}
        </div>
    );
}
