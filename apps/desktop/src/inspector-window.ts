/* What the inspector touches of a guest's web contents. */
export interface InspectedGuest {
    setDevToolsWebContents(contents: Electron.WebContents): void;
    inspectElement(x: number, y: number): void;
    openDevTools(options: Electron.OpenDevToolsOptions): void;
    once(event: 'devtools-opened', listener: () => void): unknown;
}

export interface InspectorWindow {
    readonly webContents: Electron.WebContents;
    once(event: 'ready-to-show', listener: () => void): unknown;
    isDestroyed(): boolean;
    isVisible(): boolean;
    show(): void;
}

export interface InspectorWindowOptions<Parent> {
    width: number;
    height: number;
    title: string;
    show: false;
    backgroundColor: string;
    parent?: Parent;
}

/*
 * A child of the window the page is in, so macOS opens it in that window's Space, a full-screen one
 * included, and keeps it above it. `setVisibleOnAllWorkspaces` stays out: on macOS it turns the whole app
 * into a UI element and back, which hides the Dock icon and takes a full-screen window out of its Space.
 */
export function openInspectorWindow<Parent, Window extends InspectorWindow>(
    guest: InspectedGuest,
    parent: Parent | null,
    create: (options: InspectorWindowOptions<Parent>) => Window,
    at?: { x: number; y: number }
): Window {
    const window = create({ width: 960, height: 640, title: 'Inspector', show: false, backgroundColor: '#1b1b1f', ...(parent === null ? {} : { parent }) });
    // The window loads no page of its own once the developer tools take it over, so `ready-to-show` may never come.
    const show = (): void => {
        if (!window.isDestroyed() && !window.isVisible()) {
            window.show();
        }
    };
    guest.once('devtools-opened', show);
    window.once('ready-to-show', show);
    guest.setDevToolsWebContents(window.webContents);
    if (at) {
        guest.inspectElement(at.x, at.y);
    } else {
        guest.openDevTools({ mode: 'detach' });
    }
    return window;
}
