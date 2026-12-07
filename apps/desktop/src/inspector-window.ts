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

export interface InspectorParent {
    getBounds(): { x: number; y: number; width: number; height: number };
}

export interface InspectorWindowOptions<Parent> {
    width: number;
    height: number;
    x?: number;
    y?: number;
    title: string;
    show: false;
    fullscreenable: false;
    backgroundColor: string;
    parent?: Parent;
}

const WIDTH = 960;
const HEIGHT = 640;

/*
 * A child of the window the page is in, so macOS opens it in that window's Space, a full-screen one
 * included, and keeps it above it. `setVisibleOnAllWorkspaces` stays out: on macOS it turns the whole app
 * into a UI element and back, which hides the Dock icon and takes a full-screen window out of its Space.
 * It is centered on its parent, since Electron places a child without a position off every screen. Not
 * full-screen capable, so macOS takes it for an auxiliary window that stands in the Space of a full-screen
 * Ruimte, where a window that can go full screen opens in a full-screen Space of its own in place of Ruimte's.
 */
export function openInspectorWindow<Parent extends InspectorParent, Window extends InspectorWindow>(
    guest: InspectedGuest,
    parent: Parent | null,
    create: (options: InspectorWindowOptions<Parent>) => Window,
    at?: { x: number; y: number }
): Window {
    const over = parent === null ? null : parent.getBounds();

    const window = create({
        width: WIDTH,
        height: HEIGHT,
        title: 'Inspector',
        show: false,
        fullscreenable: false,
        backgroundColor: '#1b1b1f',
        ...(parent === null || over === null
            ? {}
            : { parent, x: Math.round(over.x + (over.width - WIDTH) / 2), y: Math.round(over.y + (over.height - HEIGHT) / 2) })
    });

    // Whichever comes first, since the developer tools take over the window's contents.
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
