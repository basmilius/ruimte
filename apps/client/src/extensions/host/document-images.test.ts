import { describe, expect, test } from 'bun:test';
import type { ExtensionFileReadResult, RequestMap } from '@ruimte/contracts';
import { projectImageReader } from '@/extensions/host/document-images';
import type { Transport } from '@/transport';

const PNG = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==';
const EXTENSION = { id: 'acme.docs', projectId: 'project-1', folder: '/work/atlas' };

/* A machine that answers `extension.fileRead` from files it holds by full path, and lists what it was asked. */
function machineWith(files: Record<string, ExtensionFileReadResult>, features: string[] = ['extension.fileRead']) {
    const asked: RequestMap['extension.fileRead']['payload'][] = [];
    const link = {
        connection: { features },
        async request(type: string, payload: RequestMap['extension.fileRead']['payload']) {
            expect(type).toBe('extension.fileRead');
            asked.push(payload);

            const file = files[payload.path];

            if (file === undefined) {
                throw new Error(`No file ${payload.path}`);
            }

            return file;
        }
    } as unknown as Pick<Transport, 'request' | 'connection'>;

    return { link, asked };
}

describe('the images of a rendered document', () => {
    test('reads an image through the extension read of the machine, by its folded path, with its type from its bytes', async () => {
        const { link, asked } = machineWith({ '/work/atlas/logo.png': { kind: 'bytes', data: PNG, version: 'v1' } });
        const image = await projectImageReader(link, EXTENSION)('/work/atlas/docs/../logo.png');

        expect(image.type).toBe('image/png');
        expect(asked).toEqual([{ id: 'acme.docs', projectId: 'project-1', path: '/work/atlas/logo.png', as: 'bytes' }]);
    });

    test('takes an SVG by its name, since its bytes are text', async () => {
        const { link } = machineWith({ '/work/atlas/chart.svg': { kind: 'bytes', data: btoa('<svg xmlns="http://www.w3.org/2000/svg"/>'), version: 'v1' } });

        expect((await projectImageReader(link, EXTENSION)('/work/atlas/chart.svg')).type).toBe('image/svg+xml');
    });

    test('refuses a path outside the project before the machine is asked, and a file that is no image', async () => {
        const { link, asked } = machineWith({ '/work/atlas/notes.txt': { kind: 'bytes', data: btoa('Plain words'), version: 'v1' } });
        const read = projectImageReader(link, EXTENSION);

        await expect(read('/work/atlas/../secrets/key.png')).rejects.toMatchObject({ code: 'outside-project' });
        await expect(read('/etc/passwd')).rejects.toMatchObject({ code: 'outside-project' });
        expect(asked).toEqual([]);
        await expect(read('/work/atlas/notes.txt')).rejects.toMatchObject({ code: 'unsupported' });
    });

    test('asks no machine that does not answer the extension read', async () => {
        const { link, asked } = machineWith({}, []);

        await expect(projectImageReader(link, EXTENSION)('/work/atlas/logo.png')).rejects.toMatchObject({ code: 'unavailable' });
        expect(asked).toEqual([]);
    });
});
