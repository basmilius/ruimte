import type { PublicWeb } from './public-get.ts';

interface FakePage {
    status?: number;
    contentType?: string;
    location?: string;
    body?: string | Uint8Array;
}

/* A web of a few pages by address. Every host has a public address, unless `hosts` gives it another. */
export class FakeWeb implements PublicWeb {
    readonly pages = new Map<string, FakePage>();
    readonly hosts = new Map<string, string>();
    readonly got: string[] = [];

    async resolve(hostname: string): Promise<string[]> {
        return [this.hosts.get(hostname) ?? '93.184.216.34'];
    }

    async get(url: URL): Promise<Awaited<ReturnType<PublicWeb['get']>>> {
        this.got.push(url.href);
        const page = this.pages.get(url.href);

        if (page === undefined) {
            throw new Error('connect ECONNREFUSED');
        }

        const { status = 200, contentType = null, location = null, body = '' } = page;

        return {
            status,
            contentType,
            location,
            body: (async function* () {
                yield typeof body === 'string' ? new TextEncoder().encode(body) : body;
            })()
        };
    }
}
