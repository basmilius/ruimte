type GuestDebugger = Pick<Electron.Debugger, 'attach' | 'detach' | 'isAttached' | 'on' | 'off' | 'sendCommand'>;

interface DebuggerGuest {
    readonly debugger: GuestDebugger;
    isDestroyed(): boolean;
    isDevToolsOpened(): boolean;
    on(event: 'destroyed' | 'devtools-opened', listener: () => void): unknown;
    off(event: 'destroyed' | 'devtools-opened', listener: () => void): unknown;
}

interface DebuggerCallbacks {
    // The caller tracks the custom inspector window, including while it is opening.
    isInspecting(): boolean;
    onMessage(method: string, params: unknown, sessionId: string): void;
    onClose(reason: string): void;
}

export function attachGuestDebugger(guest: DebuggerGuest, callbacks: DebuggerCallbacks) {
    if (guest.isDestroyed() || callbacks.isInspecting() || guest.isDevToolsOpened() || guest.debugger.isAttached()) {
        throw new Error('Guest debugger is unavailable');
    }

    const debuggerPort = guest.debugger;
    debuggerPort.attach();
    let active = true;
    const pending = new Set<(error: Error) => void>();

    const onMessage = (_event: Electron.Event, method: string, params: unknown, sessionId: string): void => {
        if (active) {
            callbacks.onMessage(method, params, sessionId);
        }
    };
    const onDetach = (_event: Electron.Event, reason: string): void => finish(reason, false);
    const onDestroyed = (): void => finish('Guest destroyed', false);
    const onInspect = (): void => close('Inspect opened');

    const finish = (reason: string, detachOwned: boolean): void => {
        if (!active) {
            return;
        }

        active = false;
        guest.off('devtools-opened', onInspect);
        guest.off('destroyed', onDestroyed);
        debuggerPort.off('message', onMessage);
        debuggerPort.off('detach', onDetach);
        for (const reject of pending) {
            reject(new Error(reason));
        }
        pending.clear();

        try {
            // A native detach event already ended our attachment, even if another owner attached afterward.
            if (detachOwned && !guest.isDestroyed() && debuggerPort.isAttached()) {
                debuggerPort.detach();
            }
        } finally {
            callbacks.onClose(reason);
        }
    };

    // The Inspect action can call close before opening DevTools to give the user immediate priority.
    const close = (reason = 'Guest debugger closed'): void => finish(reason, true);

    guest.on('destroyed', onDestroyed);
    guest.on('devtools-opened', onInspect);
    debuggerPort.on('detach', onDetach);
    debuggerPort.on('message', onMessage);

    return {
        close,
        async sendCommand(method: string, params?: object, sessionId?: string): Promise<unknown> {
            if (!active) {
                throw new Error('Guest debugger closed');
            }

            return new Promise((resolve, reject) => {
                pending.add(reject);
                try {
                    const command = debuggerPort.sendCommand(method, params, sessionId);
                    void command.then(
                        (result) => {
                            if (pending.delete(reject)) {
                                resolve(result);
                            }
                        },
                        (error: unknown) => {
                            if (pending.delete(reject)) {
                                reject(error);
                            }
                        }
                    );
                } catch (error) {
                    pending.delete(reject);
                    reject(error);
                }
            });
        }
    };
}
