import { beforeEach, describe, expect, test } from 'bun:test';
import { MAX_CAPTURES } from '@/browser/page-snapshots';
import { HtmlSnapshots, useHtmlSnapshots } from './html-snapshots';

interface Pending {
    key: string;
    resolve(png: Uint8Array | null): void;
}

let captures: Pending[];
let revoked: string[];
let made: number;
let widths: number[];
let snapshots: HtmlSnapshots;

const PNG = new Uint8Array([1, 2, 3]);

/* Lets every promise the store chains settle. */
async function settleAll(): Promise<void> {
    for (let i = 0; i < 10; i++) {
        await Promise.resolve();
    }
}

function take(key: string, width = 400): void {
    snapshots.take(key, width, () => new Promise((resolve) => captures.push({ key, resolve })));
}

async function photograph(key: string): Promise<void> {
    take(key);
    await settleAll();
    captures.find((capture) => capture.key === key)!.resolve(PNG);
    captures = captures.filter((capture) => capture.key !== key);
    await settleAll();
}

function pictures(): Record<string, string> {
    return useHtmlSnapshots.getState().byKey;
}

beforeEach(() => {
    useHtmlSnapshots.setState({ byKey: {} });
    captures = [];
    revoked = [];
    made = 0;
    widths = [];
    snapshots = new HtmlSnapshots(
        {
            shrink: async (_png, width) => {
                widths.push(width);
                return new Blob(['webp']);
            },
            createUrl: () => `blob:${++made}`,
            revokeUrl: (url) => revoked.push(url),
            drawn: async () => undefined
        },
        2
    );
});

describe('the pictures of HTML previews', () => {
    test('keep the picture under the machine and path it was taken for, at the asked width', async () => {
        take('local:/work/home.html', 512);
        await settleAll();
        captures[0]!.resolve(PNG);
        await settleAll();
        expect(pictures()).toEqual({ 'local:/work/home.html': 'blob:1' });
        expect(widths).toEqual([512]);
    });

    test('a new picture of the same file takes the place of the old one', async () => {
        await photograph('a');
        await photograph('a');
        expect(pictures()).toEqual({ a: 'blob:2' });
        expect(revoked).toEqual(['blob:1']);
    });

    test('past the limit the picture least recently taken or shown goes', async () => {
        await photograph('a');
        await photograph('b');
        snapshots.touch('a');
        await photograph('c');
        expect(pictures()).toEqual({ a: 'blob:1', c: 'blob:3' });
        expect(revoked).toEqual(['blob:2']);
    });

    test('a capture that fails keeps the last picture', async () => {
        await photograph('a');
        take('a');
        await settleAll();
        captures[0]!.resolve(null);
        await settleAll();
        expect(pictures()).toEqual({ a: 'blob:1' });
        expect(revoked).toEqual([]);
    });

    test('takes a few pictures at once, and a newer ask replaces one still waiting', async () => {
        for (const key of ['a', 'b', 'c', 'd', 'c']) {
            take(key);
        }
        await settleAll();
        expect(captures).toHaveLength(MAX_CAPTURES);

        for (const capture of captures) {
            capture.resolve(null);
        }

        await settleAll();
        // The second ask for `c` took the place of the first, so `c` goes once, after `d`.
        expect(captures.map((capture) => capture.key)).toEqual(['a', 'b', 'd', 'c']);
    });
});
