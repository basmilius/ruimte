import { randomUUID } from 'node:crypto';
import type { LiveStreamFrame } from '@ruimte/contracts';
import { LiveSinks, type LiveSink } from '../client-sinks.ts';
import { FrameFanout, streamKeyOf } from '../streams/frame-fanout.ts';
import { LiveStreamHub, type LiveFrameSource } from '../streams/live-stream.ts';
import type { PageDriver } from './page-driver.ts';

/* One page at one width, filmed while it has a viewer. */
class PageSource implements LiveFrameSource {
    readonly format = 'jpeg';
    private readonly driver: PageDriver;
    private readonly width: number;
    private end: (() => Promise<void>) | null = null;

    constructor(driver: PageDriver, width: number) {
        this.driver = driver;
        this.width = width;
    }

    async start(publish: (frame: LiveStreamFrame) => void): Promise<void> {
        this.end = await this.driver.film(this.width, publish);
    }

    async stop(): Promise<void> {
        const { end } = this;
        this.end = null;
        await end?.();
    }
}

interface Film {
    streamId: string;
    driver: PageDriver;
    viewers: Set<string>;
    unregister(): void;
}

interface Watch {
    clientId: string;
    film: string;
}

/*
 * Who watches which page. A page is filmed once per width, from the first viewer until the last one
 * leaves, and nothing of it is kept or logged. The streams stay in here: a picture of an agent's
 * page has no address under `/live-stream`.
 */
export class BrowserRunFilms {
    private readonly streams = new LiveStreamHub();
    private readonly sinks = new LiveSinks();
    private readonly frames = new FrameFanout(this.streams, this.sinks);
    private readonly films = new Map<string, Film>();
    private readonly watches = new Map<string, Watch>();

    subscribe(clientId: string, sink: LiveSink): () => void {
        return this.sinks.subscribe(clientId, sink);
    }

    async watch(clientId: string, watchId: string, page: { key: string; driver: PageDriver }, width: number): Promise<void> {
        const key = streamKeyOf(clientId, watchId);
        this.leave(key);
        const filmKey = streamKeyOf(page.key, `${width}`);
        const standing = this.films.get(filmKey);
        // A page that crashed and was opened again has another driver, whose pictures the old film never gets.
        const film = standing?.driver === page.driver ? standing : this.film(filmKey, page.driver, width);
        this.watches.set(key, { clientId, film: filmKey });
        film.viewers.add(key);
        try {
            await this.frames.start(key, film.streamId, clientId, ({ sequence, width: across, height, data }) => ({
                event: 'browserRun.frame',
                payload: { watchId, sequence, width: across, height },
                bytes: data
            }));
        } catch (error) {
            this.leave(key);
            throw error;
        }
    }

    unwatch(clientId: string, watchId: string): void {
        this.leave(streamKeyOf(clientId, watchId));
    }

    /* For a client that lost a picture while its link was behind; an unchanged page sends no other. */
    resend(clientId: string, watchId: string): void {
        this.frames.resend(streamKeyOf(clientId, watchId), clientId);
    }

    /* The channel of a client closed. */
    detachAll(clientId: string): void {
        for (const [key, watch] of [...this.watches]) {
            if (watch.clientId === clientId) {
                this.leave(key);
            }
        }
    }

    /* Somebody watches that page, at any width. */
    watched(pageKey: string): boolean {
        return [...this.films.keys()].some((filmKey) => (JSON.parse(filmKey) as string[])[0] === pageKey);
    }

    /* The page went, and its viewers with it. */
    end(pageKey: string): void {
        for (const [filmKey, film] of [...this.films]) {
            if ((JSON.parse(filmKey) as string[])[0] === pageKey) {
                [...film.viewers].forEach((viewer) => this.leave(viewer));
            }
        }
    }

    /* A person turned live pages off, or the daemon stops. */
    stop(): void {
        for (const key of [...this.watches.keys()]) {
            this.leave(key);
        }
    }

    private film(key: string, driver: PageDriver, width: number): Film {
        const standing = this.films.get(key);
        [...(standing?.viewers ?? [])].forEach((viewer) => this.leave(viewer));
        const streamId = randomUUID();
        const film: Film = { streamId, driver, viewers: new Set(), unregister: this.streams.register(streamId, new PageSource(driver, width)) };
        this.films.set(key, film);
        return film;
    }

    private leave(key: string): void {
        const watch = this.watches.get(key);
        const film = watch === undefined ? undefined : this.films.get(watch.film);
        if (watch === undefined || film === undefined) {
            return;
        }
        this.watches.delete(key);
        this.frames.stop(key, watch.clientId);
        film.viewers.delete(key);
        if (film.viewers.size === 0) {
            this.films.delete(watch.film);
            film.unregister();
        }
    }
}
