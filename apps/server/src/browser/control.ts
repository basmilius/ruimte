import { randomUUID } from 'node:crypto';
import { CodedError } from '@adecore/agents';
import { Serializer } from '@adecore/utils/async';
import {
    BrowserControlCommandSchema,
    BrowserControlPortsSchema,
    type BrowserControlBinding,
    type BrowserControlChanged,
    type BrowserControlCommand,
    type BrowserControlEvent,
    type BrowserControlHold,
    type BrowserControlPorts,
    type BrowserControlReply,
    type BrowserControlSet,
    type BrowserControlState,
    type BrowserControlTarget
} from '@ruimte/contracts';
import { ClientSinks } from '../client-sinks.ts';
import type { ClientConnection, SessionSink } from '../wire.ts';
import type { BrowserControlPermission, BrowserControlStorage } from './control-store.ts';

interface ControlHost {
    holds(clientId: string, projectId: string): boolean;
    location(target: BrowserControlTarget): string | null;
    owner(): Promise<string>;
    ownsSession(sessionId: string): Promise<boolean>;
}

interface Page {
    client: ClientConnection;
    identity: BrowserControlHold;
    location: string;
    owner: string;
    lease?: ReturnType<typeof setTimeout>;
    expiresAt?: number;
}

export interface BrowserControlRecipient {
    readonly clientId: string;
    readonly binding: BrowserControlBinding;
}

interface ClosingControl {
    binding: BrowserControlBinding;
    client: ClientConnection;
    failed: boolean;
    retrying?: boolean;
}

type ControlReceiver = (recipient: BrowserControlRecipient, message: BrowserControlReply | BrowserControlEvent) => boolean;

function keyOf(target: BrowserControlTarget): string {
    return JSON.stringify([target.projectId, target.kind, target.id]);
}

function refused(): never {
    throw new CodedError('forbidden', 'Browser control requires a verified page and project');
}

function mayManage(client: ClientConnection): boolean {
    const access = client.access;
    return (
        !client.closed &&
        access !== undefined &&
        access.peer === undefined &&
        ((access.sessionId === null && access.reachability === 'loopback' && access.desktop === true) || (access.sessionId !== null && access.direct === true))
    );
}

const PAGE_LEASE_MS = 8_000;

export class BrowserControl {
    private readonly sinks = new ClientSinks();
    private readonly clients = new Map<string, ClientConnection>();
    private readonly observers = new Set<string>();
    private readonly pendingHolds = new Map<string, symbol>();
    private readonly pages = new Map<string, Page>();
    private readonly active = new Map<string, BrowserControlRecipient>();
    private readonly revisions = new Map<string, BrowserControlChanged>();
    private readonly closing = new Map<string, ClosingControl>();
    private readonly busy = new Map<BrowserControlRecipient, { agentName?: string }>();
    private readonly storage: BrowserControlStorage;
    private readonly host: ControlHost;
    private readonly permissions = new Map<string, BrowserControlPermission>();
    private readonly changes = new Serializer();
    private pendingRevocation = false;
    private receive: ControlReceiver | null = null;
    private readonly revoked = new Set<(recipient: BrowserControlRecipient) => void>();

    constructor(host: ControlHost, storage: BrowserControlStorage, saved: readonly BrowserControlPermission[]) {
        this.host = host;
        this.storage = storage;
        const duplicates = new Set<string>();
        for (const permission of saved) {
            const key = keyOf(permission.target);
            if (this.permissions.has(key)) {
                duplicates.add(key);
            }
            this.permissions.set(key, permission);
        }
        for (const key of duplicates) {
            this.permissions.delete(key);
        }
    }

    connect(client: ClientConnection, sink: SessionSink): () => void {
        this.clients.set(client.id, client);
        const unsubscribe = this.sinks.subscribe(client.id, sink);
        return () => {
            this.detachAll(client.id);
            this.clients.delete(client.id);
            this.observers.delete(client.id);
            unsubscribe();
        };
    }

    private requireProject(client: ClientConnection, projectId: string): void {
        if (!mayManage(client) || !this.host.holds(client.id, projectId)) {
            refused();
        }
    }

    private async ownerFor(client: ClientConnection, projectId: string): Promise<string> {
        this.requireProject(client, projectId);
        const sessionId = client.access?.sessionId;
        if (sessionId !== null && (sessionId === undefined || !(await this.host.ownsSession(sessionId)))) {
            refused();
        }
        const owner = await this.host.owner();
        this.requireProject(client, projectId);
        this.observers.add(client.id);
        return owner;
    }

    async hold(client: ClientConnection, browserId: string, identity: BrowserControlHold): Promise<boolean> {
        const pendingKey = JSON.stringify([client.id, browserId]);
        const pending = Symbol();
        this.pendingHolds.set(pendingKey, pending);
        try {
            return await this.changes.run(() => this.registerPage(client, browserId, identity, () => this.pendingHolds.get(pendingKey) === pending));
        } finally {
            if (this.pendingHolds.get(pendingKey) === pending) {
                this.pendingHolds.delete(pendingKey);
            }
        }
    }

    private async registerPage(client: ClientConnection, browserId: string, identity: BrowserControlHold, current: () => boolean): Promise<boolean> {
        this.requireProject(client, identity.target.projectId);
        // The account channel currently authenticates a device, without attesting its desktop guest.
        if (client.access?.sessionId !== null || identity.target.id !== browserId) {
            refused();
        }
        const owner = await this.ownerFor(client, identity.target.projectId);
        if (!current() || this.clients.get(client.id) !== client) {
            return false;
        }
        const key = keyOf(identity.target);
        let existing = this.pages.get(key);
        if (existing?.expiresAt !== undefined && this.active.has(key) && Date.now() >= existing.expiresAt) {
            this.dropPage(key, existing);
            existing = undefined;
        }
        if (existing && existing.client !== client) {
            refused();
        }
        const location = this.host.location(identity.target);
        const permission = this.permissions.get(key);
        if (
            permission &&
            (permission.location !== location ||
                permission.owner !== owner ||
                permission.route !== identity.route ||
                permission.partition !== identity.partition)
        ) {
            this.release(client.id, browserId);
            await this.disable([identity.target]);
            refused();
        }
        if (location === null || identity.partition !== 'persist:ruimte') {
            refused();
        }
        if (existing && (existing.identity.pageId !== identity.pageId || existing.identity.route !== identity.route)) {
            this.release(client.id, browserId);
            refused();
        }
        for (const [otherKey, page] of this.pages) {
            if (otherKey !== key && page.identity.pageId === identity.pageId) {
                refused();
            }
        }
        const page = existing ?? { client, identity, location, owner };
        this.pages.set(key, page);
        if (this.active.has(key)) {
            this.refreshLease(key, page);
        } else {
            this.activate(key, page);
        }
        return true;
    }

    release(clientId: string, browserId: string): void {
        this.pendingHolds.delete(JSON.stringify([clientId, browserId]));
        for (const [key, page] of this.pages) {
            if (page.client.id === clientId && page.identity.target.id === browserId) {
                this.dropPage(key, page);
            }
        }
    }

    detachAll(clientId: string): void {
        for (const [key, page] of this.pages) {
            if (page.client.id === clientId) {
                this.dropPage(key, page, false);
            }
        }
        for (const [generation, recipient] of this.closing) {
            if (recipient.client.id === clientId && !recipient.failed) {
                this.closing.delete(generation);
                this.publishCurrent(recipient.binding.target);
            }
        }
    }

    releaseProject(clientId: string, projectId: string): void {
        for (const [key, page] of this.pages) {
            if (page.client.id === clientId && page.identity.target.projectId === projectId) {
                this.pendingHolds.delete(JSON.stringify([clientId, page.identity.target.id]));
                this.dropPage(key, page);
            }
        }
    }

    private dropPage(key: string, page: Page, tellHolder = true): void {
        this.pages.delete(key);
        clearTimeout(page.lease);
        const wasActive = this.revoke(key, tellHolder);
        if (wasActive) {
            this.changed(page.identity.target, this.permissions.has(key), false);
        }
    }

    private activate(key: string, page: Page): void {
        if (
            this.active.has(key) ||
            !this.permissions.has(key) ||
            this.closingFor(page.identity.target) ||
            this.pages.get(key) !== page ||
            !mayManage(page.client) ||
            !this.host.holds(page.client.id, page.identity.target.projectId) ||
            this.host.location(page.identity.target) !== page.location
        ) {
            return;
        }
        const { target, pageId, route } = page.identity;
        const generation = randomUUID();
        this.active.set(key, { clientId: page.client.id, binding: { version: 1, target, pageId, generation, route } });
        this.refreshLease(key, page);
        this.changed(target, true, true, generation);
    }

    private refreshLease(key: string, page: Page): void {
        clearTimeout(page.lease);
        page.expiresAt = Date.now() + PAGE_LEASE_MS;
        page.lease = setTimeout(() => this.dropPage(key, page), PAGE_LEASE_MS);
        page.lease.unref();
    }

    private revoke(key: string, tellHolder = true): boolean {
        const active = this.active.get(key);
        if (!active) {
            return false;
        }
        this.active.delete(key);
        clearTimeout(this.pages.get(key)?.lease);
        this.busy.delete(active);
        const client = this.clients.get(active.clientId);
        if (tellHolder && client && !client.closed) {
            this.closing.set(active.binding.generation, { binding: active.binding, client, failed: false });
            this.sinks.to(client.id, { event: 'browser.controlClose', payload: { binding: active.binding, seq: 0 } });
        }
        for (const listener of this.revoked) {
            listener(active);
        }
        return true;
    }

    private changed(target: BrowserControlTarget, enabled: boolean, active: boolean, generation: string = randomUUID()): void {
        const value: BrowserControlChanged = {
            version: 1,
            target,
            enabled,
            generation,
            status: active ? 'enabled' : this.closingFor(target) ? 'revoking' : enabled ? 'unavailable' : 'disabled'
        };
        const recipient = this.active.get(keyOf(target));
        const agentName = recipient && this.busy.get(recipient)?.agentName;
        if (agentName) {
            value.status = 'in-use';
            value.agentName = agentName;
        }
        this.revisions.set(keyOf(target), value);
        for (const [clientId, client] of this.clients) {
            if ((client.access?.desktop === true || this.observers.has(clientId)) && mayManage(client) && this.host.holds(clientId, target.projectId)) {
                this.sinks.to(clientId, { event: 'browser.controlChanged', payload: value });
            }
        }
    }

    private closingFor(target: BrowserControlTarget): ClosingControl | undefined {
        return [...this.closing.values()].find((recipient) => keyOf(recipient.binding.target) === keyOf(target));
    }

    private publishCurrent(target: BrowserControlTarget): void {
        const key = keyOf(target);
        const active = this.active.get(key);
        this.changed(target, this.permissions.has(key), active !== undefined, active?.binding.generation ?? this.revisions.get(key)?.generation ?? undefined);
    }

    acquire(recipient: BrowserControlRecipient, agentName?: string): (() => void) | null {
        if (!this.isCurrent(recipient) || this.busy.has(recipient)) {
            return null;
        }
        const claim = { agentName: agentName?.trim().slice(0, 256) || (agentName === undefined ? undefined : 'Agent') };
        this.busy.set(recipient, claim);
        if (claim.agentName) {
            this.publishCurrent(recipient.binding.target);
        }
        return () => {
            if (this.busy.get(recipient) !== claim) {
                return;
            }
            this.busy.delete(recipient);
            if (claim.agentName) {
                const { target } = recipient.binding;
                const key = keyOf(target);
                const page = this.pages.get(key);
                this.revoke(key);
                this.changed(target, this.permissions.has(key), false);
                if (page) {
                    this.activate(key, page);
                }
            }
        };
    }

    private overview(projectId: string, owner: string): BrowserControlState {
        const rows = new Map<string, BrowserControlChanged>();
        for (const [key, permission] of this.permissions) {
            if (permission.target.projectId === projectId && permission.owner === owner) {
                rows.set(
                    key,
                    this.revisions.get(key) ?? {
                        version: 1,
                        target: permission.target,
                        enabled: true,
                        generation: null,
                        status: 'unavailable'
                    }
                );
            }
        }
        for (const [key, row] of this.revisions) {
            if (row.target.projectId === projectId && !row.enabled) {
                rows.set(key, row);
            }
        }
        return { version: 1, projectId, targets: [...rows.values()] };
    }

    async agentTargets(projectId: string): Promise<BrowserControlChanged[]> {
        const owner = await this.host.owner();
        return this.overview(projectId, owner).targets.filter(({ enabled, target }) => enabled && this.host.location(target) !== null);
    }

    state(client: ClientConnection, projectId: string): Promise<BrowserControlState> {
        return this.changes.run(async () => {
            return this.overview(projectId, await this.ownerFor(client, projectId));
        });
    }

    set(client: ClientConnection, request: BrowserControlSet): Promise<BrowserControlState> {
        return this.changes.run(async () => {
            const projectId = 'stopAll' in request ? request.projectId : request.target.projectId;
            const owner = await this.ownerFor(client, projectId);
            if ('stopAll' in request) {
                const targets = [...this.permissions.values()].map(({ target }) => target);
                targets.push(...[...this.pages.values()].map(({ identity }) => identity.target));
                targets.push(...[...this.closing.values()].map(({ binding }) => binding.target));
                await this.disable(targets.filter((target) => target.projectId === projectId));
                return this.overview(projectId, owner);
            }

            const { target, expectedGeneration } = request;
            const key = keyOf(target);
            if ((this.revisions.get(key)?.generation ?? null) !== expectedGeneration) {
                throw new CodedError('browser-control-stale', 'Browser control changed. Refresh its state and try again');
            }
            if (!request.enabled) {
                if (!this.permissions.has(key) && !this.revisions.has(key) && this.host.location(target) === null) {
                    refused();
                }
                await this.disable([target]);
                return this.overview(projectId, owner);
            }

            const page = this.pages.get(key);
            if (!page) {
                throw new CodedError('forbidden', 'Agent control requires a verified desktop browser page. Pages streamed from the machine are unsupported.');
            }
            if (
                this.closingFor(target) ||
                page.client !== client ||
                page.owner !== owner ||
                page.identity.pageId !== request.pageId ||
                page.identity.route !== request.route ||
                this.host.location(target) !== page.location
            ) {
                refused();
            }
            await this.persistRevocations();
            if (!this.permissions.has(key)) {
                const permission = { target, owner, location: page.location, route: page.identity.route, partition: page.identity.partition };
                await this.storage.replace([...this.permissions.values(), permission], false);
                this.permissions.set(key, permission);
            }
            this.activate(key, page);
            if (!this.active.has(key)) {
                this.changed(target, true, false);
            }
            return this.overview(projectId, owner);
        });
    }

    private async disable(targets: readonly BrowserControlTarget[]): Promise<void> {
        this.pendingRevocation ||= targets.length > 0;
        for (const [key, target] of new Map(targets.map((target) => [keyOf(target), target]))) {
            const closing = this.closingFor(target);
            this.permissions.delete(key);
            this.revoke(key);
            this.changed(target, false, false);
            if (closing?.failed && !closing.retrying && this.clients.get(closing.client.id) === closing.client && !closing.client.closed) {
                closing.retrying = true;
                this.sinks.to(closing.client.id, { event: 'browser.controlClose', payload: { binding: closing.binding, seq: 0 } });
            }
        }
        await this.persistRevocations();
    }

    private async persistRevocations(): Promise<void> {
        if (this.pendingRevocation) {
            await this.storage.replace([...this.permissions.values()], true);
            this.pendingRevocation = false;
        }
    }

    reconcile(projectId: string): Promise<void> {
        const targets = [...this.permissions.values()]
            .filter(({ target, location }) => target.projectId === projectId && this.host.location(target) !== location)
            .map(({ target }) => target);
        // Withdraw live recipients immediately, including while a storage update is in flight.
        for (const [key, page] of this.pages) {
            if (page.identity.target.projectId === projectId && this.host.location(page.identity.target) !== page.location) {
                targets.push(page.identity.target);
                this.dropPage(key, page);
            }
        }
        return this.changes.run(() => this.disable(targets));
    }

    ownerChanged(clearAll = false): Promise<void> {
        this.observers.clear();
        for (const [key, page] of this.pages) {
            this.dropPage(key, page);
        }
        return this.changes.run(async () => {
            const owner = await this.host.owner();
            await this.disable([...this.permissions.values()].filter((permission) => clearAll || permission.owner !== owner).map(({ target }) => target));
        });
    }

    /** Caller authorization belongs at the agent entry point, before asking for a page. */
    async recipient(target: BrowserControlTarget): Promise<BrowserControlRecipient | null> {
        const key = keyOf(target);
        const active = this.active.get(key);
        const page = this.pages.get(key);
        return active && page && page.owner === (await this.host.owner()) && this.isCurrent(active) ? active : null;
    }

    isCurrent(recipient: BrowserControlRecipient): boolean {
        const { target } = recipient.binding;
        const key = keyOf(target);
        const page = this.pages.get(key);
        return (
            this.active.get(key) === recipient &&
            page !== undefined &&
            page.expiresAt !== undefined &&
            Date.now() < page.expiresAt &&
            this.clients.get(recipient.clientId) === page.client &&
            mayManage(page.client) &&
            this.host.holds(page.client.id, target.projectId) &&
            this.host.location(target) === page.location
        );
    }

    async send(
        recipient: BrowserControlRecipient,
        outbound: { event: 'browser.controlCommand'; payload: BrowserControlCommand } | { event: 'browser.controlPorts'; payload: BrowserControlPorts }
    ): Promise<boolean> {
        if (
            (await this.recipient(recipient.binding.target)) !== recipient ||
            !this.isCurrent(recipient) ||
            !sameBinding(recipient.binding, outbound.payload.binding)
        ) {
            return false;
        }
        if (outbound.event === 'browser.controlCommand') {
            const parsed = BrowserControlCommandSchema.safeParse(outbound.payload);
            if (!parsed.success || parsed.data.deadline <= Date.now()) {
                return false;
            }
            this.sinks.to(recipient.clientId, { event: outbound.event, payload: parsed.data });
        } else {
            const parsed = BrowserControlPortsSchema.safeParse(outbound.payload);
            if (!parsed.success) {
                return false;
            }
            this.sinks.to(recipient.clientId, { event: outbound.event, payload: parsed.data });
        }
        return true;
    }

    onRevoked(listener: (recipient: BrowserControlRecipient) => void): () => void {
        this.revoked.add(listener);
        return () => this.revoked.delete(listener);
    }

    receiveWith(receiver: ControlReceiver): void {
        this.receive = receiver;
    }

    async incoming(client: ClientConnection, message: BrowserControlReply | BrowserControlEvent): Promise<void> {
        const active = await this.recipient(message.binding.target);
        if (
            !active ||
            !this.isCurrent(active) ||
            this.clients.get(active.clientId) !== client ||
            !sameBinding(active.binding, message.binding) ||
            !this.receive?.(active, message)
        ) {
            refused();
        }
    }

    async close(client: ClientConnection, binding: BrowserControlBinding, seq: number): Promise<void> {
        // A holder uses sequence zero to report that desktop cleanup could not be confirmed.
        if (seq === 0) {
            const closing = this.closing.get(binding.generation);
            if (closing) {
                if (closing.client !== client || this.clients.get(client.id) !== client || client.closed || !sameBinding(closing.binding, binding)) {
                    refused();
                }
                closing.failed = true;
                closing.retrying = false;
                return;
            }
        }
        const key = keyOf(binding.target);
        const active = seq === 0 ? this.active.get(key) : await this.recipient(binding.target);
        if (!active || !this.isCurrent(active) || this.clients.get(active.clientId) !== client || !sameBinding(active.binding, binding)) {
            refused();
        }
        if (seq === 0) {
            this.closing.set(binding.generation, { binding: active.binding, client, failed: true });
            this.pendingRevocation = this.permissions.delete(key) || this.pendingRevocation;
        }
        const page = this.pages.get(key);
        if (page) {
            this.pendingHolds.delete(JSON.stringify([client.id, binding.target.id]));
            this.dropPage(key, page, false);
        }
        if (seq !== 0) {
            this.sinks.to(client.id, { event: 'browser.controlClosed', payload: { binding, seq } });
        } else {
            await this.changes.run(() => this.persistRevocations());
        }
    }

    closed(client: ClientConnection, binding: BrowserControlBinding, seq: number): void {
        const active = this.closing.get(binding.generation);
        if (
            !active ||
            active.client !== client ||
            this.clients.get(client.id) !== client ||
            client.closed ||
            !sameBinding(active.binding, binding) ||
            seq !== 0 ||
            (active.failed && !active.retrying)
        ) {
            refused();
        }
        this.closing.delete(binding.generation);
        const key = keyOf(binding.target);
        const page = this.pages.get(key);
        if (page) {
            this.activate(key, page);
        }
        if (!this.active.has(key)) {
            this.publishCurrent(binding.target);
        }
    }
}

function sameBinding(first: BrowserControlBinding, second: BrowserControlBinding): boolean {
    return (
        first.version === second.version &&
        first.generation === second.generation &&
        first.pageId === second.pageId &&
        first.route === second.route &&
        keyOf(first.target) === keyOf(second.target)
    );
}
