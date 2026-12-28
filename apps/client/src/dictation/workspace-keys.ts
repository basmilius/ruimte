import { isApplePlatform, isInFloatingLayer } from '@adecore/ui';
import { commandForKey } from '@/commands/registry';
import type { WorkspaceKeys } from '@/commands/workspace-keys';
import { cancelDictation, stopDictation, toggleFocusedDictation, useDictation } from '@/dictation/controller';

/* Holding the key past this long dictates only while it is held; a tap toggles. */
const HOLD_MS = 400;

/* Whether this release lets go of the chord that was pressed: its key, or any of its modifiers. */
function endsChord(press: KeyboardEvent, release: KeyboardEvent): boolean {
    return (
        release.code === press.code ||
        (release.key === 'Meta' && press.metaKey) ||
        (release.key === 'Control' && press.ctrlKey) ||
        (release.key === 'Alt' && press.altKey) ||
        (release.key === 'Shift' && press.shiftKey)
    );
}

export function dictationKeys(): WorkspaceKeys {
    let press: KeyboardEvent | null = null;

    return {
        capture(event) {
            if (!event.isComposing && !isInFloatingLayer(event.target) && commandForKey('workspace', event, isApplePlatform()) === 'dictation') {
                if (event.repeat) {
                    event.preventDefault();
                    event.stopPropagation();

                    return true;
                }
                const starting = useDictation.getState().phase === 'idle' || useDictation.getState().phase === 'error';
                if (toggleFocusedDictation()) {
                    press = starting ? event : null;
                    event.preventDefault();
                    event.stopPropagation();
                }

                return true;
            }
            if (event.key === 'Escape' && useDictation.getState().targetId !== null) {
                const failed = useDictation.getState().phase === 'error';
                cancelDictation();
                press = null;

                // Nothing is being recorded any more, so the key is also for what has the focus.
                if (failed) {
                    return false;
                }

                event.preventDefault();
                event.stopPropagation();

                return true;
            }

            return false;
        },
        keyup(event) {
            if (press !== null && endsChord(press, event)) {
                if (event.timeStamp - press.timeStamp >= HOLD_MS) {
                    stopDictation();
                }
                press = null;
            }
        },
        blur() {
            press = null;
            cancelDictation();
        },
        dispose: () => cancelDictation()
    };
}
