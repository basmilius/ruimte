import { randomUUID } from 'node:crypto';
import type { ComputerView, LiveStreamFrame } from '@ruimte/contracts';
import { bestEffort } from '../best-effort.ts';
import { LiveSinks, type LiveSink } from '../client-sinks.ts';
import { FrameFanout, streamKeyOf } from '../streams/frame-fanout.ts';
import { LiveStreamHub, type LiveFrameSource } from '../streams/live-stream.ts';
import type { AgentSession } from './agent-session.ts';
import type { FilmMessage } from './film-protocol.ts';
import { FilmKeyResultSchema, type FilmView } from './helper-protocol.ts';

/* One agent's window at one width, as the helper films it while it has a viewer. */
class FilmSource implements LiveFrameSource {
    readonly format = 'h264';
    /* What the helper last said of the window, for a viewer that joins later. */
    view: FilmView | null = null;
    private readonly session: AgentSession;
    private readonly width: number;
    private readonly told: (view: FilmView) => void;
    private readonly ended: () => void;
    private film: { id: string; close: () => void } | null = null;

    constructor(session: AgentSession, width: number, told: (view: FilmView) => void, ended: () => void) {
        this.session = session;
        this.width = width;
        this.told = told;
        this.ended = ended;
    }

    async start(publish: (frame: LiveStreamFrame) => void): Promise<void> {
        const id = randomUUID();

        const message = (next: FilmMessage): void => {
            if (next.type === 'frame') {
                publish(next.frame);
            } else {
                this.view = next.view;
                this.told(next.view);
            }
        };

        this.film = { id, close: await this.session.film(id, this.width, { message, ended: this.ended }) };
    }

    async stop(): Promise<void> {
        this.film?.close();
        this.film = null;
        this.view = null;
    }

    requestKeyFrame(): void {
        if (this.film !== null) {
            void bestEffort('film-key', this.session.ask({ command: 'film-key', film: this.film.id }, FilmKeyResultSchema));
        }
    }
}

interface Film {
    streamId: string;
    source: FilmSource;
    viewers: Set<string>;
    unregister: () => void;
}

interface Watch {
    clientId: string;
    watchId: string;
    film: string;
}

function viewOf(watchId: string, view: FilmView | null): ComputerView {
    if (view?.state !== 'live') {
        return { watchId, locked: view?.state === 'locked', picture: null };
    }

    const { state: _state, title, cursor, ...picture } = view;

    return { watchId, locked: false, picture: { ...picture, title: title ?? null, cursor: cursor ?? null } };
}

/*
 * Who watches the window of which agent. The helper films a window once per width, from the first
 * viewer until the last one leaves, and nothing of it is kept or logged. The streams stay in here:
 * a picture of somebody's screen has no address under `/live-stream`.
 */
export class ComputerFilms {
    private readonly streams = new LiveStreamHub();
    private readonly sinks = new LiveSinks();
    private readonly frames = new FrameFanout(this.streams, this.sinks);
    private readonly films = new Map<string, Film>();
    private readonly watches = new Map<string, Watch>();

    subscribe(clientId: string, sink: LiveSink): () => void {
        return this.sinks.subscribe(clientId, sink);
    }

    async watch(clientId: string, watchId: string, session: AgentSession, width: number): Promise<void> {
        const key = streamKeyOf(clientId, watchId);
        this.leave(key);

        const filmKey = streamKeyOf(session.nodeId, `${width}`);
        const film = this.films.get(filmKey) ?? this.film(filmKey, session, width);
        this.watches.set(key, { clientId, watchId, film: filmKey });
        film.viewers.add(key);

        if (film.source.view !== null) {
            this.tell(key, viewOf(watchId, film.source.view));
        }

        try {
            await this.frames.start(key, film.streamId, clientId, ({ sequence, width: across, height, keyFrame, data }) => ({
                event: 'computer.video',
                payload: { watchId, sequence, width: across, height, format: 'h264', keyFrame: keyFrame === true },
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

    /* The channel of a client closed. */
    detachAll(clientId: string): void {
        for (const [key, watch] of [...this.watches]) {
            if (watch.clientId === clientId) {
                this.leave(key);
            }
        }
    }

    /* For a client that dropped frames while its link was behind. */
    requestKeyFrame(clientId: string, watchId: string): void {
        const watch = this.watches.get(streamKeyOf(clientId, watchId));
        const film = watch === undefined ? undefined : this.films.get(watch.film);

        if (film !== undefined) {
            this.streams.requestKeyFrame(film.streamId);
        }
    }

    stop(): void {
        for (const key of [...this.watches.keys()]) {
            this.leave(key);
        }
    }

    private film(key: string, session: AgentSession, width: number): Film {
        const streamId = randomUUID();
        const film: Film = {
            streamId,
            viewers: new Set(),
            source: new FilmSource(
                session,
                width,
                (view) => film.viewers.forEach((viewer) => this.tell(viewer, viewOf(this.watches.get(viewer)?.watchId ?? '', view))),
                () => this.end(film)
            ),
            unregister: () => undefined
        };
        film.unregister = this.streams.register(streamId, film.source);
        this.films.set(key, film);

        return film;
    }

    /* The helper went away under its viewers, who watch again if they still look. */
    private end(film: Film): void {
        for (const viewer of [...film.viewers]) {
            const watchId = this.watches.get(viewer)?.watchId;

            if (watchId !== undefined) {
                this.tell(viewer, { watchId, locked: false, picture: null, ended: true });
            }

            this.leave(viewer);
        }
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

    private tell(key: string, view: ComputerView): void {
        const watch = this.watches.get(key);

        if (watch !== undefined) {
            this.sinks.to(watch.clientId, { event: 'computer.view', payload: view });
        }
    }
}
