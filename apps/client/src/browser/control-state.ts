import {
    BrowserControlChangedSchema,
    BrowserControlStateResultSchema,
    type BrowserControlChanged,
    type BrowserControlSet,
    type BrowserControlTarget
} from '@ruimte/contracts';
import { createStore } from 'zustand';
import { fireAndForget, type Transport, TransportError } from '@/transport-api/transport';
import { machineAnswers } from '@/transport/features';

export type ControlPage = { pageId: string; route: string; stop: () => void };
type Rows = ReadonlyMap<string, BrowserControlChanged>;
type Phase = 'offline' | 'legacy' | 'loading' | 'ready' | 'error';
type Pending = { target: BrowserControlTarget; enabled: boolean } | 'all' | null;
interface ControlState {
    phase: Phase;
    rows: Rows;
    pending: Pending;
}

export function controlKey(target: Pick<BrowserControlTarget, 'kind' | 'id'>): string {
    return JSON.stringify([target.kind, target.id]);
}

const EMPTY: ControlState = { phase: 'offline', rows: new Map(), pending: null };

export class BrowserControlState {
    readonly store = createStore<ControlState>(() => EMPTY);
    private listeners = 0;
    private stopWatch: (() => void) | null = null;
    private epoch = 0;
    private changes: Map<string, BrowserControlChanged> | null = null;

    private readonly link: Transport | null;
    readonly projectId: string;
    private readonly whenProjectOpen: () => Promise<void>;
    private readonly pageOf: (id: string) => ControlPage | undefined;

    constructor(link: Transport | null, projectId: string, whenProjectOpen: () => Promise<void>, pageOf: (id: string) => ControlPage | undefined) {
        this.link = link;
        this.projectId = projectId;
        this.whenProjectOpen = whenProjectOpen;
        this.pageOf = pageOf;
    }

    connectionStamp(): number {
        return this.epoch;
    }

    retain(): () => void {
        const link = this.link;
        if (link === null) {
            return () => undefined;
        }
        this.listeners += 1;
        if (this.listeners === 1) {
            const offEvent = link.on('browser.controlChanged', (payload) => {
                const parsed = BrowserControlChangedSchema.safeParse(payload);
                const state = this.store.getState();
                if (!parsed.success || parsed.data.target.projectId !== this.projectId || !this.supported()) {
                    return;
                }
                const row = parsed.data;
                const key = controlKey(row.target);
                this.changes?.set(key, row);
                if (state.phase === 'ready') {
                    this.store.setState({ rows: new Map(state.rows).set(key, row) });
                }
            });
            const offStatus = link.subscribeStatus(() => this.reconnect());
            this.stopWatch = () => {
                offEvent();
                offStatus();
            };
            this.reconnect();
        }
        return () => {
            this.listeners -= 1;
            if (this.listeners === 0) {
                this.stopWatch?.();
                this.stopWatch = null;
                this.invalidate('offline');
            }
        };
    }

    private supported(): boolean {
        return (
            this.link?.status === 'open' &&
            machineAnswers(this.link.connection, 'browser.controlState') &&
            machineAnswers(this.link.connection, 'browser.controlSet')
        );
    }

    private invalidate(phase: Phase): void {
        this.epoch += 1;
        this.changes = null;
        this.store.setState({ ...EMPTY, phase });
    }

    private reconnect(): void {
        this.invalidate(this.link?.status !== 'open' ? 'offline' : this.supported() ? 'loading' : 'legacy');
        if (this.supported()) {
            this.refresh();
        }
    }

    refresh(): void {
        const link = this.link;
        if (link === null || !this.supported() || this.changes !== null) {
            return;
        }
        void fireAndForget(
            'browser.controlState',
            this.sync(() => link.request('browser.controlState', { version: 1, projectId: this.projectId }))
        );
    }

    private async sync(request: () => Promise<unknown>, pending: Pending = null): Promise<void> {
        const epoch = this.epoch;
        const changes = new Map<string, BrowserControlChanged>();
        this.changes = changes;
        this.store.setState({ pending, ...(pending === null ? { phase: 'loading' } : {}) });
        try {
            if (pending === null) {
                await this.whenProjectOpen();
            }
            if (epoch !== this.epoch || !this.supported()) {
                return;
            }
            const result = await request();
            if (epoch !== this.epoch) {
                if (pending !== null) {
                    throw new TransportError('disconnected', 'Browser control confirmation was lost');
                }
                return;
            }
            const rows = this.readRows(result);
            for (const [key, row] of changes) {
                rows.set(key, row);
            }
            this.store.setState({ phase: 'ready', rows });
        } catch (error) {
            if (epoch !== this.epoch && pending === null) {
                return;
            }
            if (epoch === this.epoch) {
                this.store.setState({ phase: 'error', rows: EMPTY.rows });
            }
            throw error;
        } finally {
            if (epoch === this.epoch) {
                this.changes = null;
                this.store.setState({ pending: null });
            }
        }
    }

    private readRows(result: unknown): Map<string, BrowserControlChanged> {
        const snapshot = BrowserControlStateResultSchema.safeParse(result);
        if (!snapshot.success || snapshot.data.projectId !== this.projectId) {
            throw new TransportError('browser-control-stale', 'Invalid browser control state');
        }
        const rows = new Map<string, BrowserControlChanged>();
        for (const row of snapshot.data.targets) {
            const key = controlKey(row.target);
            if (row.target.projectId !== this.projectId || rows.has(key)) {
                throw new TransportError('browser-control-stale', 'Invalid browser control target');
            }
            rows.set(key, row);
        }
        return rows;
    }

    page(id: string): ControlPage | undefined {
        return this.pageOf(id);
    }

    async set(target: BrowserControlTarget, expectedGeneration: string | null, page?: Pick<ControlPage, 'pageId' | 'route'>): Promise<void> {
        const link = this.link;
        const state = this.store.getState();
        const row = state.rows.get(controlKey(target));
        if (
            link === null ||
            !this.supported() ||
            state.phase !== 'ready' ||
            state.pending !== null ||
            (page !== undefined && row?.status === 'revoking') ||
            target.projectId !== this.projectId ||
            (row?.generation ?? null) !== expectedGeneration ||
            (row?.enabled ?? false) === (page !== undefined)
        ) {
            throw new TransportError('browser-control-stale', 'Browser control changed');
        }
        const current = this.pageOf(target.id);
        if (page !== undefined && (current?.pageId !== page.pageId || current.route !== page.route)) {
            throw new TransportError('browser-control-holder', 'The page holder changed');
        }
        if (page === undefined) {
            current?.stop();
        }
        const base = { version: 1, target, expectedGeneration } as const;
        const request: BrowserControlSet =
            page === undefined ? { ...base, enabled: false } : { ...base, enabled: true, pageId: page.pageId, route: page.route };
        await this.sync(() => link.request('browser.controlSet', request), { target, enabled: request.enabled });
    }

    async stopAll(): Promise<void> {
        const link = this.link;
        const state = this.store.getState();
        if (link === null || !this.supported() || state.phase !== 'ready' || state.pending !== null) {
            throw new TransportError('browser-control-stale', 'Browser control changed');
        }
        for (const row of state.rows.values()) {
            if (row.enabled) {
                this.pageOf(row.target.id)?.stop();
            }
        }
        await this.sync(() => link.request('browser.controlSet', { version: 1, projectId: this.projectId, stopAll: true }), 'all');
    }
}
