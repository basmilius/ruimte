/* The title of the page the proxy answers with when nothing on the machine took the connection. The client reads a page by it, since a `<webview>` tells no status code. */
export function closedPortTitle(host: string): string {
    return `${host} did not open`;
}
