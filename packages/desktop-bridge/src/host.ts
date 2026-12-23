/*
 * How the page reaches the quiet machine a desktop app in machine mode `none` runs beside itself: the address of its
 * API on loopback and its local secret, which the page trades for a ticket as it does for the machine of mode `local`.
 * It is no workspace and no machine a person picks: the page talks to it only for the `server/` of the extensions
 * installed on it and for their machine sources.
 */
export interface HostConnection {
    /* `http://127.0.0.1:<port>`. */
    url: string;
    secret: string;
}

export interface HostBridge {
    /* The host while it runs and proved it holds its secret; null while it does not run. Starts nothing. */
    connection(): Promise<HostConnection | null>;
    /* Starts the host when it does not run, for an install of an extension with a `server/` or a machine source a person opens. */
    start(): Promise<HostConnection>;
}
