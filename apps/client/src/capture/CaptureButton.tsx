import { IconButton, Tooltip, useNow } from '@adecore/ui';
import { formatClockDuration } from '@adecore/ui/format';
import { Square, TriangleAlert, Video } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { useCaptureAbility } from '@/capture/availability';
import { useRecording } from '@/capture/controls';
import { stopCapture } from '@/capture/flow';
import { openCapturePicker, useCapturePicker } from '@/capture/picker-state';
import { useKeyOf } from '@/surface/shortcut-overrides';

/*
 * The one door to a screenshot or recording of Ruimte, at the foot of the rail of every window. While a view or node is
 * recorded it is a red dot with the time and stops it; a recording of the whole window shows only a plain
 * stop here, since the rail is in that video and the shell's floating controls keep the time.
 */
export function CaptureButton() {
    const { t } = useTranslation('shell');
    const ability = useCaptureAbility();
    const recording = useRecording();
    const pickerOpen = useCapturePicker((s) => s.open);
    const recordKey = useKeyOf('capture-record');
    const live = recording?.phase === 'recording' && recording.startedAt !== null;
    const now = useNow(1_000, live);

    if (!ability.screenshot && !ability.video) {
        return null;
    }

    if (recording?.phase === 'starting' || recording?.phase === 'saving') {
        return (
            <IconButton
                icon={Video}
                busy
                disabled
                label={recording.phase === 'starting' ? t('capture.rail.starting') : t('capture.rail.saving')}
                tooltipSide="left"
            />
        );
    }

    if (recording?.phase === 'unsaved') {
        return (
            <IconButton
                icon={TriangleAlert}
                label={t('capture.rail.unsaved')}
                tooltipSide="left"
                className="text-status-needs-you hover:text-status-needs-you"
                onClick={() => void stopCapture()}
            />
        );
    }

    if (recording?.phase === 'recording') {
        if (recording.aim.kind === 'window' || recording.startedAt === null) {
            return <IconButton icon={Square} label={t('capture.rail.stop')} kbd={recordKey} tooltipSide="left" onClick={() => void stopCapture()} />;
        }

        const time = formatClockDuration(Math.max(0, now - recording.startedAt));

        return (
            <Tooltip label={t('capture.rail.stop')} kbd={recordKey} side="left">
                <button
                    type="button"
                    aria-label={t('capture.rail.recording', { label: recording.label, time })}
                    className="app-no-drag flex w-10 shrink-0 flex-col items-center gap-0.5 rounded-md py-1 text-xs text-text hover:bg-surface-hover"
                    onClick={() => void stopCapture()}
                >
                    <span className="size-2 rounded-full bg-status-error" aria-hidden />
                    <span className="tabular-nums">{time}</span>
                </button>
            </Tooltip>
        );
    }

    return (
        <IconButton
            icon={Video}
            label={t('capture.rail.open')}
            kbd={recordKey}
            tooltipSide="left"
            active={pickerOpen}
            onClick={() => openCapturePicker(ability.video ? null : 'screenshot')}
        />
    );
}
