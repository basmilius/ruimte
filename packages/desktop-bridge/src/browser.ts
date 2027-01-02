/* The partitions a `<webview>` may name: a browser node's, a sealed HTML preview's, and beside these only one the shell made for another machine. */
export const BROWSER_PARTITION = 'persist:ruimte';
export const PREVIEW_PARTITION = 'preview';

export interface BrowserRouteBinding {
    webContentsId: number;
    endpointId: string;
    owner?: string;
    localMachineId?: string;
}

export interface BrowserRouteBlocked {
    webContentsId: number;
    url: string;
}

/* A server that wants a name and password before it shows the page. */
export interface BrowserSignInRequest {
    id: number;

    /* Scheme, host and port of the server. */
    origin: string;

    /* The server refused the name and password it got before. */
    again: boolean;
}

export interface BrowserSignIn {
    webContentsId: number;

    /* Null once there is nothing left to answer. */
    request: BrowserSignInRequest | null;
}

export interface BrowserSignInAnswer {
    webContentsId: number;
    id: number;

    /* Null when the person cancels, and the server's own refusal shows. */
    credentials: { username: string; password: string } | null;
}
