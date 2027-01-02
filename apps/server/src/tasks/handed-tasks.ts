import { join } from 'node:path';
import { RecordDirectory } from '@adecore/agents';
import { TaskStore } from '@adecore/agents/coordination';
import { ClientSinks } from '@adecore/agents/host';
import type { Task } from '@ruimte/contracts';
import { z } from 'zod';

const HandOverSchema = z.object({
    // The chat that gave the tasks and opened the agents, and the one that goes on with them.
    fromId: z.string().min(1),
    toId: z.string().min(1),
    taskIds: z.array(z.string().min(1)),
    agentIds: z.array(z.string().min(1)),
    // Later ones win, so a task handed on twice belongs to the last chat.
    order: z.number().int().nonnegative(),
    // Set once everything that hangs on these tasks moved along; the next start finishes one without it.
    settled: z.literal(true).optional()
});

export type HandOver = z.infer<typeof HandOverSchema>;

type TaskSink = Parameters<TaskStore['subscribe']>[1];

/*
 * The tasks of this machine, with the chat each belongs to now. The shared store never changes who gave a task, so
 * a hand-over is one file of its own that names all of its tasks, and every read here answers the chat it names.
 * One file, so a restart finds either the whole set handed over or none of it.
 */
export class HandedTaskStore extends TaskStore {
    private readonly handOvers: RecordDirectory<HandOver>;
    /* The chats each handed task belonged to, the one that has it now last. */
    private readonly givers = new Map<string, string[]>();
    private readonly heard = new Set<(task: Task) => void>();
    private readonly clients = new ClientSinks<Parameters<TaskSink>[0]>();

    constructor(home: string) {
        super(home);
        this.handOvers = new RecordDirectory({ dir: join(home, 'handed-tasks'), schema: HandOverSchema, idOf: (handOver) => handOver.toId });
    }

    override async load(): Promise<void> {
        await Promise.all([super.load(), this.handOvers.load()]);

        for (const handOver of this.handOvers.all().sort((left, right) => left.order - right.order)) {
            this.follow(handOver);
        }
    }

    /* Hands tasks over at once in memory; resolves once that is on disk and everyone heard whose they are. */
    async handOn(work: Omit<HandOver, 'order' | 'settled'>): Promise<HandOver> {
        const order = Math.max(0, ...this.handOvers.all().map((entry) => entry.order)) + 1;
        const handOver: HandOver = { ...work, order };
        this.follow(handOver);
        await this.handOvers.write(handOver);

        for (const id of handOver.taskIds) {
            this.tell(id);
        }

        return handOver;
    }

    /* The hand-overs a restart cut short, oldest first. */
    unsettled(): HandOver[] {
        return this.handOvers
            .all()
            .filter((handOver) => handOver.settled !== true)
            .sort((left, right) => left.order - right.order);
    }

    async settleHandOver(handOver: HandOver): Promise<void> {
        await (handOver.taskIds.length === 0 ? this.handOvers.remove(handOver.toId) : this.handOvers.write({ ...handOver, settled: true }));
    }

    /* Forgets the finished hand-overs whose tasks are all gone. */
    async pruneHandOvers(): Promise<void> {
        await this.handOvers.prune((handOver) => handOver.settled === true && handOver.taskIds.every((id) => super.get(id) === undefined));
    }

    /* Whether this chat gave the task before it was handed on. */
    gaveBefore(chatId: string, taskId: string): boolean {
        return this.givers.get(taskId)?.slice(0, -1).includes(chatId) === true;
    }

    override all(): Task[] {
        return super.all().map((task) => this.current(task));
    }

    override get(id: string): Task | undefined {
        const task = super.get(id);

        return task === undefined ? undefined : this.current(task);
    }

    override openFor(childId: string): Task | undefined {
        const task = super.openFor(childId);

        return task === undefined ? undefined : this.current(task);
    }

    override async settle(...settled: Parameters<TaskStore['settle']>): Promise<Task | null> {
        const task = await super.settle(...settled);

        return task === null ? null : this.current(task);
    }

    override async handOver(id: string, childId: string): Promise<Task | null> {
        const task = await super.handOver(id, childId);

        return task === null ? null : this.current(task);
    }

    override onChange(listener: (task: Task) => void): () => void {
        const hear = (task: Task): void => listener(this.current(task));
        const stop = super.onChange(hear);
        this.heard.add(hear);

        return () => {
            stop();
            this.heard.delete(hear);
        };
    }

    override subscribe(clientId: string, sink: TaskSink): () => void {
        const hear: TaskSink = ({ event, payload }) => sink({ event, payload: { task: this.current(payload.task) } });
        const stop = super.subscribe(clientId, hear);
        const forget = this.clients.subscribe(clientId, hear);

        return () => {
            stop();
            forget();
        };
    }

    private current(task: Task): Task {
        const parentId = this.givers.get(task.id)?.at(-1);

        return parentId === undefined || parentId === task.parentId ? task : { ...task, parentId };
    }

    private follow({ fromId, toId, taskIds }: HandOver): void {
        for (const id of taskIds) {
            this.givers.set(id, [...(this.givers.get(id) ?? [fromId]), toId]);
        }
    }

    private tell(id: string): void {
        const task = this.get(id);

        if (task === undefined) {
            return;
        }

        for (const listener of this.heard) {
            listener(task);
        }

        this.clients.emit({ event: 'task.changed', payload: { task } });
    }
}
