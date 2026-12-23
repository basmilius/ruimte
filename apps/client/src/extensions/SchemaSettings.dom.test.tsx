import { afterEach, beforeEach, expect, test } from 'bun:test';
import { machineSettingKey } from '@ruimte/contracts';
import { act } from 'react';
import { useMachineStorage } from '@/extensions/host/machine-storage';
import { SchemaSettings } from '@/extensions/SchemaSettings';
import { useContributions, type SettingField } from '@/state/extension-registry';
import { TransportError } from '@/transport';
import { clickOn, mount, until, type Mounted } from '../../testing/dom';
import { connectFakeMachine, FakeMachine } from '../../testing/fake-machine';

const ID = 'acme.standup';
const FIELDS: readonly SettingField[] = [
    { key: 'time', type: 'time', label: 'Time', default: '09:00', scope: 'machine' },
    { key: 'days', type: 'number', label: 'Days', default: 5, min: 1, max: 7, scope: 'machine' }
];

let machine: FakeMachine;
let page: Mounted;
let disconnect: () => void;

beforeEach(() => {
    machine = new FakeMachine();
    disconnect = connectFakeMachine(machine);
    page = mount();
});

afterEach(async () => {
    await page.unmount();
    disconnect();
});

function input(label: string): HTMLInputElement {
    return page.host.querySelector(`input[aria-label="${label}"]`)!;
}

/* As a person types it and goes on to the next field. */
async function enter(label: string, text: string): Promise<void> {
    await act(async () => {
        Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(input(label), text);
        input(label).dispatchEvent(new Event('input', { bubbles: true }));
    });
    await act(async () => {
        input(label).dispatchEvent(new FocusEvent('focusout', { bubbles: true }));
    });
}

test('a time and a number a person sets land on the machine, and one out of range goes back to what was kept', async () => {
    const before = useContributions.getState().extensionSchemas;

    useContributions.setState({ extensionSchemas: [{ id: ID, fields: FIELDS, groups: [{ fields: FIELDS }], tabs: [] }] });
    machine.answer('extension.storageGet', ({ key }) => ({ value: key === machineSettingKey('days') ? 3 : undefined }));

    try {
        await page.render(<SchemaSettings id={ID} />);
        await until(() => input('Days').value === '3');

        expect(input('Time').value).toBe('09:00');

        await enter('Time', '17:30');
        await enter('Days', '9');

        expect(input('Days').value).toBe('3');

        await enter('Days', '4');

        expect(machine.requests('extension.storageSet')).toEqual([
            { id: ID, key: machineSettingKey('time'), value: '17:30' },
            { id: ID, key: machineSettingKey('days'), value: 4 }
        ]);
    } finally {
        await act(async () => useContributions.setState({ extensionSchemas: before }));
    }
});

function Counter({ report }: { report(text: string): void }) {
    const [count, setCount] = useMachineStorage(machine, 'here', ID, 'count', 0, report);

    return (
        <button
            onClick={() => {
                setCount((last) => last + 1);
                setCount((last) => last + 1);
            }}
        >
            {count}
        </button>
    );
}

test('a setter that is a function waits for what the machine holds, and a refused write goes back to it', async () => {
    const answer = Promise.withResolvers<{ value: unknown }>();
    const reports: string[] = [];

    machine.answer('extension.storageGet', () => answer.promise);
    await page.render(<Counter report={(text) => void reports.push(text)} />);

    const button = page.host.querySelector('button')!;

    await clickOn(button);

    expect(machine.requests('extension.storageSet')).toEqual([]);

    answer.resolve({ value: 40 });
    await until(() => button.textContent === '42');

    expect(machine.requests('extension.storageSet').map(({ value }) => value)).toEqual([41, 42]);

    machine.answer('extension.storageSet', () => {
        throw new TransportError('limit', 'Too much is kept');
    });
    await clickOn(button);
    await until(() => reports.length === 2);

    expect(button.textContent).toBe('42');
});
