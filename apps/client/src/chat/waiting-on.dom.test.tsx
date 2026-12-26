import { afterEach, expect, test } from 'bun:test';
import { useChats } from '@adecore/agents-react/state';
import type { Task } from '@ruimte/contracts';
import { useWaitingOn } from '@/chat/waiting-on';
import { endpointKey } from '@/state/keys';
import { useSessions } from '@/state/sessions';
import { useTasks } from '@/state/tasks';
import { chatInfoOf } from '../../testing/chat-info';
import { mount, type Mounted } from '../../testing/dom';

const HERE = 'machine-here';
const THERE = 'machine-there';

function task(childId: string, patch: Partial<Task> = {}): Task {
    return {
        id: `task-${childId}`,
        projectId: 'p1',
        parentId: 'lead',
        childId,
        title: 'Lexer',
        prompt: '',
        status: 'open',
        result: null,
        createdAt: 1,
        settledAt: null,
        wake: 'pending',
        ...patch
    };
}

function Line() {
    return <output>{useWaitingOn('lead', HERE)}</output>;
}

let page: Mounted;

async function lineFor(given: Task): Promise<string | null> {
    useChats.getState().status(endpointKey(HERE, 'lead'), chatInfoOf('lead', { delegating: true }));
    useTasks.getState().putTask(HERE, given);
    page = mount();
    await page.render(<Line />);

    return page.host.querySelector('output')!.textContent;
}

afterEach(async () => {
    await page.unmount();
    useTasks.getState().forget(HERE);
    useSessions.setState({ byKey: {} });
    useChats.setState({ byKey: {}, statusByKey: {}, activityByKey: {} });
});

test('a child on another machine that needs the person is what its parent waits on', async () => {
    useChats.getState().status(endpointKey(THERE, 'child'), chatInfoOf('child', { status: 'needs-you' }));

    expect(await lineFor(task('child', { machine: THERE }))).toContain('needs you');
});

test('a child in a terminal that needs the person is what its parent waits on', async () => {
    useSessions.setState({
        byKey: { [endpointKey(HERE, 'shell')]: { status: 'running', agent: { kind: 'claude', live: true, status: 'needs-you', updatedAt: 1 } } as never }
    });

    expect(await lineFor(task('shell'))).toContain('needs you');
});
