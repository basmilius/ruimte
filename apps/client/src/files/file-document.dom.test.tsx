import { describe, expect, test } from 'bun:test';
import { Suspense } from 'react';
import { FileDocument } from '@/files/FileDocument';
import { mount, until } from '../../testing/dom';

const TEXT = [
    '![Beside](chart.png)',
    '![Up](../logo.png)',
    '![Root](/etc/secret.png)',
    '![File](file:///etc/secret.png)',
    '![Web](https://ruimte.app/a.png)'
].join('\n\n');

describe('a document drawn with a reader of its own', () => {
    test('reads every image of its own once, by its full path, through the reader, and draws one that reads the computer as broken', async () => {
        const asked: string[] = [];
        const page = mount();
        const readImage = async (path: string) => {
            asked.push(path);

            return new Blob(['png'], { type: 'image/png' });
        };

        await page.render(
            <Suspense fallback={null}>
                <FileDocument path="/work/atlas/docs/plan.md" text={TEXT} readImage={readImage} />
            </Suspense>
        );
        await until(() => page.host.querySelectorAll('img').length === 5);

        const sources = Object.fromEntries([...page.host.querySelectorAll('img')].map((image) => [image.alt, image.getAttribute('src')]));

        expect(asked.toSorted()).toEqual(['/etc/secret.png', '/work/atlas/docs/../logo.png', '/work/atlas/docs/chart.png']);
        expect(sources.Beside).toStartWith('data:image/png;base64,');
        expect(sources.File).toBeNull();
        expect(sources.Web).toBe('https://ruimte.app/a.png');
    });
});
