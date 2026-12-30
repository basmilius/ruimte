import { join } from 'node:path';
import { RecordDirectory } from '@adecore/agents';
import type { TaskStore } from '@adecore/agents/coordination';
import type { Task } from '@ruimte/contracts';
import { z } from 'zod';
import { ClientSinks } from '../client-sinks.ts';

const MovedTaskSchema = z.object({
    taskId: z.string().min(1),
    // The project the chat of the task moved to.
    projectId: z.string().min(1)
});

type MovedTask = z.infer<typeof MovedTaskSchema>;

/*
 * The project of each task whose chat moved out of Chats. The task itself keeps naming the project it was
 * given in, which the shared store never changes, so whoever asks for the tasks of a project asks here.
 */
export class MovedTaskStore {
    private readonly records: RecordDirectory<MovedTask>;
    private readonly sinks = new ClientSinks();
    private readonly tasks: Pick<TaskStore, 'all' | 'get'>;

    constructor(home: string, tasks: Pick<TaskStore, 'all' | 'get'>) {
        this.tasks = tasks;
        this.records = new RecordDirectory({ dir: join(home, 'moved-tasks'), schema: MovedTaskSchema, idOf: (moved) => moved.taskId });
    }

    load(): Promise<void> {
        return this.records.load();
    }

    subscribe(clientId: string, sink: Parameters<ClientSinks['subscribe']>[1]): () => void {
        return this.sinks.subscribe(clientId, sink);
    }

    /* The task as a task of the project its chat is in now. */
    placed(task: Task): Task {
        const projectId = this.records.get(task.id)?.projectId ?? task.projectId;

        return projectId === task.projectId ? task : { ...task, projectId };
    }

    ofProject(projectId: string): Task[] {
        return this.tasks
            .all()
            .map((task) => this.placed(task))
            .filter((task) => task.projectId === projectId);
    }

    /* The tasks that came to this project from another one, without the ones that were given in it. */
    movedTo(projectId: string): Task[] {
        return this.ofProject(projectId).filter((task) => this.tasks.get(task.id)?.projectId !== projectId);
    }

    /* Memory takes all of them before the first file is written, so no prune sees only some of them. */
    async move(taskIds: readonly string[], projectId: string): Promise<void> {
        await Promise.all(
            taskIds.map((taskId) => (this.tasks.get(taskId)?.projectId === projectId ? this.records.remove(taskId) : this.records.write({ taskId, projectId })))
        );
    }

    /* Every client hears these tasks again, as tasks of the project they are in now. */
    tell(taskIds: readonly string[]): void {
        for (const taskId of taskIds) {
            const task = this.tasks.get(taskId);

            if (task !== undefined) {
                this.sinks.emit({ event: 'task.changed', payload: { task: this.placed(task) } });
            }
        }
    }

    /* Forgets the tasks that are gone. */
    prune(): Promise<void> {
        return this.records.prune((moved) => this.tasks.get(moved.taskId) === undefined);
    }
}
