import { describe, expect, test } from 'bun:test';
import { createElement } from 'react';
import { FileRead } from '@/render/document';
import { RENDER_PENDING } from '@/render/ready';
import { mount, until } from '../../testing/dom';

const encoder = new TextEncoder();

describe('a file read as a document', () => {
    test('reads as reading again once its path changes, never showing the file before it under the new path', async () => {
        const answers = new Map<string, PromiseWithResolvers<{ bytes: Uint8Array; mime: string }>>();
        const read = (path: string) => {
            const answer = Promise.withResolvers<{ bytes: Uint8Array; mime: string }>();

            answers.set(path, answer);

            return answer.promise;
        };
        const mounted = mount();

        await mounted.render(createElement(FileRead, { path: 'a.md', read, staged: false }));
        answers.get('a.md')?.resolve({ bytes: encoder.encode('# First\n'), mime: 'text/markdown' });
        await until(() => mounted.host.textContent?.includes('First') === true);

        await mounted.render(createElement(FileRead, { path: 'b.md', read, staged: false }));

        expect(mounted.host.textContent).not.toContain('First');
        expect(mounted.host.querySelector(`[${RENDER_PENDING}]`)?.getAttribute(RENDER_PENDING)).toBe('the file b.md');

        answers.get('b.md')?.resolve({ bytes: encoder.encode('# Second\n'), mime: 'text/markdown' });
        await until(() => mounted.host.textContent?.includes('Second') === true);
    });
});
