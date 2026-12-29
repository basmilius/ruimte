import { existsSync, renameSync } from 'node:fs';
import { CodedError } from '@adecore/agents';
import { HomeChatSchema, type HomeChat, type HomeDevice } from '@ruimte/contracts';
import { z } from 'zod';
import { errorText } from '../error-text.ts';
import { JsonFileStore } from '../json-file-store.ts';

/* A card as an agent wrote it. `ui` is its markup, which is compiled again for the wire and never sent as it is. */
const StoredCardSchema = z.looseObject({
    id: z.string(),
    column: z.enum(['first', 'second']),
    wide: z.boolean().optional(),
    title: z.string(),
    detail: z.string().optional(),
    note: z.string().optional(),
    icon: z.string().optional(),
    tone: z.string().optional(),
    projectId: z.string().optional(),
    /* The project of the agent that wrote it, for one that works in a project. */
    writtenFrom: z.string().optional(),
    /* The chat that laid the card out and has yet to fill it, until when `ui` is empty. */
    pendingBy: z.string().optional(),
    ui: z.string()
});
export type StoredCard = z.infer<typeof StoredCardSchema>;

const StoredHeadingSchema = z.looseObject({ title: z.string(), from: z.string().optional(), routine: z.boolean().optional(), at: z.number().optional() });
export type StoredHeading = z.infer<typeof StoredHeadingSchema>;

const StoredPageSchema = z.looseObject({
    rev: z.number().int().nonnegative(),
    updatedAt: z.number().nullable(),
    heading: StoredHeadingSchema.nullable(),
    cards: z.array(StoredCardSchema)
});
export type StoredPage = z.infer<typeof StoredPageSchema>;

const StoredDeviceSchema = z.looseObject({ id: z.string(), name: z.string(), kind: z.string(), page: StoredPageSchema });
export type StoredDevice = z.infer<typeof StoredDeviceSchema>;

const HomeFileSchema = z.looseObject({
    // Goes up by one on every write of any page, which takes it as its rev. One number then says for several pages at once whether they were read.
    revision: z.number().int().nonnegative(),
    chat: HomeChatSchema.nullable(),
    devices: z.array(StoredDeviceSchema)
});
type HomeFile = z.infer<typeof HomeFileSchema>;

export type PageContent = Pick<StoredPage, 'heading' | 'cards'>;

const EMPTY_PAGE: StoredPage = { rev: 0, updatedAt: null, heading: null, cards: [] };

export function isPending({ pendingBy }: StoredCard): boolean {
    return pendingBy !== undefined;
}

export function filledCards({ cards }: Pick<PageContent, 'cards'>): StoredCard[] {
    return cards.filter((card) => !isPending(card));
}

export function isEmptyPage(page: PageContent): boolean {
    return page.heading === null && page.cards.length === 0;
}

/*
 * `$RUIMTE_HOME/home.json`: a page per device of the person and the one chat they share. A file that does not read
 * is moved aside at the start, and nothing is written while it could not be, so no write takes the only copy along.
 */
export class HomeStore {
    private readonly file: JsonFileStore<HomeFile>;
    private readonly now: () => number;
    /* The file that would not read and is still in its place. */
    private unread: string | null = null;
    private state: HomeFile;

    constructor(path: string | undefined, now: () => number) {
        this.file = new JsonFileStore(path, HomeFileSchema, 'Home starts empty', { secret: true });
        this.now = now;

        const read = this.file.read();

        if (read === null && path !== undefined && existsSync(path)) {
            this.unread = path;
            this.setAside();
        }

        this.state = read ?? { revision: 0, chat: null, devices: [] };

        // Whoever laid them out stopped with the machine, and lays them out again if it goes on.
        if (this.state.devices.some(({ page }) => page.cards.some(isPending))) {
            this.state = {
                ...this.state,
                devices: this.state.devices.map((device) => ({ ...device, page: { ...device.page, cards: filledCards(device.page) } }))
            };
        }
    }

    get revision(): number {
        return this.state.revision;
    }

    get chat(): HomeChat | null {
        return this.state.chat;
    }

    get devices(): readonly StoredDevice[] {
        return this.state.devices;
    }

    device(deviceId: string): StoredDevice | null {
        return this.state.devices.find((device) => device.id === deviceId) ?? null;
    }

    setChat(chat: HomeChat | null): void {
        this.commit({ ...this.state, chat });
    }

    /* Takes in a device with an empty page, or what it is called by now; false when nothing of that is new. */
    meet({ id, name, kind }: HomeDevice): boolean {
        const known = this.device(id);

        if (known !== null && known.name === name && known.kind === kind) {
            return false;
        }

        const devices =
            known === null
                ? [...this.state.devices, { id, name, kind, page: EMPTY_PAGE }]
                : this.state.devices.map((device) => (device.id === id ? { ...device, name, kind } : device));

        this.commit({ ...this.state, devices });

        return true;
    }

    /* Writes the pages of all these devices at once, or of none. */
    write(pages: ReadonlyMap<string, PageContent>): void {
        const revision = this.state.revision + 1;
        const updatedAt = this.now();
        const devices = this.state.devices.map((device) => {
            const content = pages.get(device.id);

            return content === undefined
                ? device
                : { ...device, page: { ...device.page, rev: revision, updatedAt, heading: content.heading, cards: content.cards } };
        });

        this.commit({ ...this.state, revision, devices });
    }

    forget(deviceId: string): boolean {
        if (this.device(deviceId) === null) {
            return false;
        }

        this.commit({ ...this.state, devices: this.state.devices.filter((device) => device.id !== deviceId) });

        return true;
    }

    /* On disk first, so nobody is told of a page a full disk did not take. */
    private commit(next: HomeFile): void {
        if (!this.setAside()) {
            throw new CodedError('home-unreadable', 'The file of Home does not read and could not be kept aside, so nothing is written over it.');
        }

        this.file.write(next);
        this.state = next;
    }

    /* False while a file that would not read is still in its place. */
    private setAside(): boolean {
        const path = this.unread;

        if (path === null) {
            return true;
        }

        // Taken away by hand, and what stands there from now on is written here.
        if (!existsSync(path)) {
            this.unread = null;

            return true;
        }

        const aside = path.replace(/(\.json)?$/, `-unreadable-${this.now()}.json`);

        try {
            renameSync(path, aside);
            this.unread = null;
            console.warn(`Kept the file of Home that would not read as ${aside}`);
        } catch (e) {
            console.warn('The file of Home that would not read could not be moved aside:', errorText(e));
        }

        return this.unread === null;
    }
}
