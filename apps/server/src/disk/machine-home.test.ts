import { beforeEach, expect, test } from 'bun:test';
import { mkdir, realpath, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { tempHomes } from '../temp-home-test-helpers.ts';
import { MachineHome } from './machine-home.ts';

const newRoot = tempHomes('ruimte-machine-home-');

let root: string;
let home: string;

beforeEach(async () => {
    root = await realpath(await newRoot());
    home = join(root, 'home');
    await mkdir(join(home, 'chats', 'chat-1.visuals'), { recursive: true });
    await mkdir(join(home, 'computer-use', 'screenshots'), { recursive: true });
    await mkdir(join(home, 'worktrees'), { recursive: true });
    await writeFile(join(home, 'local.key'), 'secret');
    await writeFile(join(home, 'chats', 'chat-1.jsonl'), 'thread');
    await writeFile(join(home, 'computer-use', 'state.json'), '{}');
});

test('stateWithin names the machine state under a home in the folder and keeps the open folders', async () => {
    expect(await new MachineHome(home).stateWithin(root)).toEqual(['home/chats/chat-1.jsonl', 'home/computer-use/state.json', 'home/local.key']);
});

test('stateWithin names nothing for a folder the home is not in', async () => {
    expect(await new MachineHome(home).stateWithin(join(home, 'worktrees'))).toEqual([]);
});

test('stateWithin names nothing for a home that does not exist', async () => {
    expect(await new MachineHome(join(root, 'missing')).stateWithin(root)).toEqual([]);
});

test.skipIf(process.platform === 'win32')('stateWithin leaves a home it cannot list out whole', async () => {
    await writeFile(join(root, 'unlistable'), '');

    expect(await new MachineHome(join(root, 'unlistable')).stateWithin(root)).toEqual(['unlistable']);
});

test('stateWithin leaves the whole home out once its list would not fit on a command line', async () => {
    await Promise.all(Array.from({ length: 600 }, (_, i) => writeFile(join(home, 'chats', `chat-with-a-long-name-${i}.jsonl`), '')));

    expect(await new MachineHome(home).stateWithin(root)).toEqual(['home']);
});
