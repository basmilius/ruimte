import { describe, expect, test } from 'bun:test';
import { WORKSPACE_CHAT_HOST } from '@/chat/workspace-host';

function targetOf(text: string): string | null {
    return WORKSPACE_CHAT_HOST.fileLinks!.target!(text, '/repo', 'local')?.path ?? null;
}

describe('the file links of a chat', () => {
    test.each([
        '@adecore/ui',
        '@types/node',
        '@/surface/panels/file-links',
        'application/json',
        'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
        'text/plain; charset=utf-8',
        'image/png',
        'and/or',
        'owner/name',
        '/api/users'
    ])('a name with a slash that is no file stays text, %s', (text) => {
        expect(targetOf(text)).toBeNull();
    });

    test.each([
        'README.md',
        'Makefile',
        'src/server/adapter.odd',
        'apps/client',
        'apps/server/src/usage/',
        './scripts/run',
        '../server/main',
        'bin/ruimte',
        '.github/workflows',
        'infra/Dockerfile',
        'tools/release.sh:12',
        'weird/place:12',
        '/Users/bas/project/LICENSE',
        '/Volumes/Work/repo',
        '/srv/app',
        '/mnt/data/repo',
        '/media/usb/repo',
        '/root/repo',
        '@adecore/ui/theme.css',
        'image/logo.png'
    ])('a file or a known folder is a link, %s', (text) => {
        expect(targetOf(text)).not.toBeNull();
    });
});
