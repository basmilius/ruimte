import { ControlError, PageControl, type ControlClock, type ControlData, type ControlEvent } from './page';

export interface ControlledGuest {
    // This adapter must already own the exact registered guest debugger and its destination and file guards.
    sendCommand(method: string, params: ControlData): Promise<unknown>;
    insertText(text: string): Promise<void>;
    allowNavigation(method: 'Page.navigate' | 'Page.reload' | 'Page.navigateToHistoryEntry', params: ControlData): boolean;
    listen(message: (method: string, params: unknown, nativeSessionId?: string) => void, detached: () => void): () => void;
    // Remove the guards and detach only this attachment. Electron owns session-scoped settings and scripts.
    detach(): void;
}

export function openGuestControl(
    guest: ControlledGuest,
    onEvent: (event: ControlEvent) => void,
    onClose: (clean: boolean) => void,
    clock?: ControlClock
): PageControl {
    return new PageControl(
        {
            async send({ method, params }) {
                switch (method) {
                    case 'Input.insertText':
                        await guest.insertText(params.text as string);
                        return {};
                    case 'Page.navigate':
                    case 'Page.reload':
                    case 'Page.navigateToHistoryEntry':
                        if (!guest.allowNavigation(method, params)) {
                            throw new ControlError(-32000, 'Browser control destination is unavailable');
                        }
                        break;
                    default:
                        break;
                }
                return guest.sendCommand(method, params);
            },
            subscribe(emit, lost) {
                return guest.listen((method, params, nativeSessionId) => {
                    if (nativeSessionId === undefined || nativeSessionId === '') {
                        emit({ method, params });
                    }
                }, lost);
            },
            close: () => guest.detach()
        },
        onEvent,
        onClose,
        clock
    );
}
