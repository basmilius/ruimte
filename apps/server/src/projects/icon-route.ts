import type { AccessOptions } from '../auth/access.ts';
import { bytesResponse, guardBytesRequest } from '../bytes/byte-route.ts';
import type { ProjectStore } from './project-store.ts';

export const PROJECTS_PATH = '/projects';

/*
 * `GET /projects/<projectId>/icon?v=<version>&theme=dark`: the image a project's folder declares.
 * `GET /projects/<projectId>/views/<viewId>/icon?v=<digest>&theme=dark`: the image a view wears, only under the
 * digest its document names now, so a cached URL never answers for other bytes.
 * Behind the same access rules as the socket, so a client sends the ticket its channel handed out.
 */
export async function handleProjectRequest(
    request: Request,
    url: URL,
    remoteAddress: string,
    options: AccessOptions,
    projects: ProjectStore
): Promise<Response> {
    const parts = url.pathname.slice(PROJECTS_PATH.length + 1).split('/');
    const projectIcon = parts.length === 2 && parts[1] === 'icon';
    const viewIcon = parts.length === 4 && parts[1] === 'views' && parts[2] !== '' && parts[3] === 'icon';
    if ((!projectIcon && !viewIcon) || parts[0] === '') {
        return new Response('Not found', { status: 404 });
    }
    const refused = await guardBytesRequest(request, remoteAddress, options);
    if (refused) {
        return refused;
    }
    const theme = url.searchParams.get('theme') === 'dark' ? 'dark' : 'light';
    if (viewIcon) {
        return viewIconResponse(projects, decodeURIComponent(parts[0]!), decodeURIComponent(parts[2]!), theme, url.searchParams.get('v') ?? '');
    }
    const file = await projects.iconFile(decodeURIComponent(parts[0]!), theme);
    if (!file) {
        return new Response('No icon', { status: 404 });
    }
    const bytes = Bun.file(file.path);
    if (!(await bytes.exists())) {
        return new Response('No icon', { status: 404 });
    }
    return bytesResponse({ mime: file.mime, size: bytes.size, body: bytes }, { inline: true });
}

async function viewIconResponse(projects: ProjectStore, projectId: string, viewId: string, theme: 'light' | 'dark', version: string): Promise<Response> {
    const served = await projects.viewIconBytes(projectId, viewId, theme, version);
    if (!served) {
        return new Response('No icon', { status: 404 });
    }
    // The bytes that were hashed, never the file read again, which could have been swapped in between.
    const body = new Blob([served.bytes as Uint8Array<ArrayBuffer>], { type: served.mime });
    return bytesResponse({ mime: served.mime, size: body.size, body }, { inline: true });
}
