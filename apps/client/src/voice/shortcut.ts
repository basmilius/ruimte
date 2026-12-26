/* A press held this long is push-to-talk: letting go ends the session it started. */
const HOLD_MS = 400;

interface VoiceShortcutActions {
    available(): boolean;
    active(): boolean;
    start(): void;
    stop(): void;
}

type VoiceShortcutPress = Pick<KeyboardEvent, 'code' | 'timeStamp' | 'repeat' | 'metaKey' | 'ctrlKey' | 'shiftKey' | 'altKey'>;
type VoiceShortcutRelease = Pick<KeyboardEvent, 'code' | 'key' | 'timeStamp'>;

/* Whether this release lets go of the pressed chord: its key, or a modifier that was down with it. */
function letsGo(press: VoiceShortcutPress, { code, key }: VoiceShortcutRelease): boolean {
    return (
        code === press.code ||
        (key === 'Meta' && press.metaKey) ||
        (key === 'Control' && press.ctrlKey) ||
        (key === 'Shift' && press.shiftKey) ||
        (key === 'Alt' && press.altKey)
    );
}

export function createVoiceShortcut(actions: VoiceShortcutActions) {
    let pressed: VoiceShortcutPress | null = null;

    return {
        press(event: VoiceShortcutPress): boolean {
            if (!actions.available() && !actions.active()) {
                return false;
            }
            if (event.repeat) {
                return true;
            }
            if (actions.active()) {
                pressed = null;
                actions.stop();
            } else {
                pressed = event;
                actions.start();
            }
            return true;
        },
        release(event: VoiceShortcutRelease): void {
            if (pressed === null || !letsGo(pressed, event)) {
                return;
            }
            const held = event.timeStamp - pressed.timeStamp >= HOLD_MS;
            pressed = null;
            if (held && actions.active()) {
                actions.stop();
            }
        },
        blur(): void {
            const pending = pressed !== null;
            pressed = null;
            if (pending && actions.active()) {
                actions.stop();
            }
        }
    };
}
