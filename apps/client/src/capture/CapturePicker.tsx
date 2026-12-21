import { Button, Icon, Segmented } from '@adecore/ui';
import { Camera, Crosshair, Layers, TriangleAlert, Video } from 'lucide-react';
import { useEffect, useRef, useState, type PointerEvent } from 'react';
import { useTranslation } from 'react-i18next';
import { aimIsPage, drawnScaleOf, sameAim } from '@/capture/aims';
import { useCaptureAbility } from '@/capture/availability';
import { confirmCapture } from '@/capture/flow';
import { useCapturePicker } from '@/capture/picker-state';
import { captureServices } from '@/capture/ports';
import type { CaptureAim, CaptureKind } from '@/capture/types';

/* A node drawn this much smaller than laid out is worth a word: the video keeps its size but loses detail. */
const SOFT_BELOW = 0.995;

/* The name of what is pointed at stands above its mark where it fits, so it never covers the title of a node. */
const CHIP_ROOM = 30;

interface Pointed {
    aim: CaptureAim;
    rect: DOMRect | null;
    label: string;
}

function point(aim: CaptureAim): Pointed | null {
    const sources = captureServices()?.sources;

    if (sources === undefined) {
        return null;
    }

    return { aim, rect: sources.aimRect(aim), label: sources.labelOf(aim) };
}

/*
 * The picker over the whole window, the way a video call shares a screen: picture or recording, then point
 * at the window, a view or a node. What lies under the mouse is marked; a click or Enter takes it, Escape
 * leaves. A shortcut opens it with its node already chosen.
 */
export function CapturePicker() {
    const open = useCapturePicker((s) => s.open);

    if (!open) {
        return null;
    }

    return <PickerOverlay />;
}

function PickerOverlay() {
    const { t } = useTranslation('shell');
    const ability = useCaptureAbility();
    const chosenKind = useCapturePicker((s) => s.kind);
    const preset = useCapturePicker((s) => s.preset);
    const root = useRef<HTMLDivElement>(null);
    const [pointing, setPointing] = useState(preset === null);
    const [pointed, setPointed] = useState<Pointed | null>(() => point(preset ?? { kind: 'window' }));
    // A shell that cannot record still takes pictures, and the other way around.
    const kind: CaptureKind = chosenKind === 'video' && !ability.video ? 'photo' : chosenKind === 'photo' && !ability.photo ? 'video' : chosenKind;

    // The keys reach the picker on its own element, so the page or editor under it hears none of them.
    useEffect(() => {
        root.current?.focus();
    }, []);

    const aimAt = (event: PointerEvent<HTMLDivElement>): void => {
        if (!pointing) {
            return;
        }

        const aim = captureServices()?.sources.aimAtPoint(event.clientX, event.clientY) ?? null;

        if (aim === null) {
            return;
        }

        if (pointed !== null && sameAim(aim, pointed.aim)) {
            // The same target can still move under the mouse, such as a node while the canvas settles.
            return;
        }

        setPointed(point(aim));
    };

    const confirm = (): void => {
        const aim = pointed?.aim ?? { kind: 'window' };
        void confirmCapture(kind, aim);
    };

    const close = (): void => useCapturePicker.getState().close();
    const soft = kind === 'video' && pointed !== null && pointed.aim.kind === 'node' && drawnScaleOf(pointed.aim, pointed.rect) < SOFT_BELOW;
    // A node on a canvas is cut from the window, since Element Capture gives no frames under the camera's
    // transform (`b1`), so what lies over it shows; a browser node's page is taken on its own.
    const covered = pointed !== null && pointed.aim.kind === 'node' && !aimIsPage(pointed.aim);
    const rect = pointed?.rect ?? null;

    const kinds = [
        ...(ability.photo ? [{ id: 'photo' as const, label: t('capture.picker.photo'), icon: Camera }] : []),
        ...(ability.video ? [{ id: 'video' as const, label: t('capture.picker.video'), icon: Video }] : [])
    ];

    return (
        <div
            ref={root}
            role="dialog"
            aria-modal="true"
            aria-label={t('capture.picker.label')}
            tabIndex={-1}
            data-capture-picker=""
            className="fixed inset-0 z-50 cursor-crosshair outline-none"
            onPointerMove={aimAt}
            onClick={confirm}
            onKeyDown={(event) => {
                if (event.key === 'Escape') {
                    event.preventDefault();
                    event.stopPropagation();
                    close();
                } else if (event.key === 'Enter' && event.target === event.currentTarget) {
                    event.preventDefault();
                    event.stopPropagation();
                    confirm();
                }
            }}
        >
            {rect !== null && (
                <div
                    data-capture-mark=""
                    aria-hidden
                    className="pointer-events-none absolute rounded-md border-2 border-accent bg-accent-soft/40"
                    style={{ left: Math.round(rect.left), top: Math.round(rect.top), width: Math.round(rect.width), height: Math.round(rect.height) }}
                />
            )}
            {pointed !== null && rect !== null && (
                <div
                    className="pointer-events-none absolute flex items-center gap-1.5 rounded-md bg-accent px-2 py-0.5 text-xs text-accent-text shadow-float"
                    style={{ left: Math.round(Math.max(8, rect.left)), top: Math.round(rect.top >= CHIP_ROOM ? rect.top - CHIP_ROOM : rect.top + 8) }}
                    role="status"
                >
                    {pointed.aim.kind === 'window' ? t('capture.picker.window') : pointed.label}
                </div>
            )}
            <div
                className="absolute top-14 left-1/2 flex w-[640px] max-w-[calc(100vw-32px)] -translate-x-1/2 cursor-default flex-col gap-2 rounded-lg border border-border bg-surface-raised p-3 text-sm text-text shadow-float"
                onPointerMove={(event) => event.stopPropagation()}
                onClick={(event) => event.stopPropagation()}
            >
                <div className="flex flex-wrap items-center gap-2">
                    {kinds.length > 1 && (
                        <Segmented
                            value={kind}
                            options={kinds}
                            label={t('capture.picker.kind')}
                            onValueChange={(value) => useCapturePicker.getState().setKind(value)}
                        />
                    )}
                    <span className="grow" />
                    {!pointing && (
                        <Button variant="ghost" size="sm" onClick={() => setPointing(true)}>
                            <Icon icon={Crosshair} size={14} /> {t('capture.picker.pointElsewhere')}
                        </Button>
                    )}
                    <Button variant="secondary" size="sm" onClick={close}>
                        {t('common:action.cancel')}
                    </Button>
                    <Button variant="primary" size="sm" onClick={confirm}>
                        {kind === 'photo' ? t('capture.picker.takePicture') : t('capture.picker.startRecording')}
                    </Button>
                </div>
                <p className="text-text-muted">{pointing ? t('capture.picker.hint') : t('capture.picker.hintPreset')}</p>
                {!ability.video && <p className="text-text-muted">{t('capture.picker.videoUnavailable')}</p>}
                {covered && (
                    <p className="flex items-start gap-1.5 text-text-muted" data-capture-covered="">
                        <Icon icon={Layers} size={14} className="mt-0.5 shrink-0" />
                        {t('capture.picker.coveredHint')}
                    </p>
                )}
                {soft && (
                    <p className="flex items-start gap-1.5 text-text-muted">
                        <Icon icon={TriangleAlert} size={14} className="mt-0.5 shrink-0 text-status-needs-you" />
                        {t('capture.picker.zoomHint')}
                    </p>
                )}
            </div>
        </div>
    );
}
