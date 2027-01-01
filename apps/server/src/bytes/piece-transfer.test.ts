import { describe, expect, test } from 'bun:test';
import { BYTES_CHUNK_MAX } from '@ruimte/contracts';
import { readPieces, sendPieces } from './piece-transfer.ts';

const DAMAGED = new Error('damaged');
const SIZE = 64 * BYTES_CHUNK_MAX;

interface Asked {
    offset: number;
    answer(): void;
    fail(error: Error): void;
}

/* A machine far away: what is asked of it waits until a test lets a round trip pass. */
class FarMachine {
    readonly asked: number[] = [];
    readonly onTheWay: Asked[] = [];
    most = 0;

    ask<T>(offset: number, answer: () => T): Promise<T> {
        const { promise, resolve, reject } = Promise.withResolvers<T>();
        this.asked.push(offset);
        this.onTheWay.push({ offset, answer: () => resolve(answer()), fail: reject });
        this.most = Math.max(this.most, this.onTheWay.length);

        return promise;
    }

    /* Answers everything on its way, `turned` with the last question first, until nothing more is asked. Answers how many round trips that took. */
    async answerAll(turned = false): Promise<number> {
        let rounds = 0;

        for (await settle(); this.onTheWay.length > 0; await settle()) {
            const round = this.onTheWay.splice(0);

            for (const question of turned ? round.reverse() : round) {
                question.answer();
            }

            rounds += 1;
        }

        return rounds;
    }
}

function settle(): Promise<void> {
    return new Promise((resolve) => setImmediate(resolve));
}

/* The bytes of a piece all name it, so what was put together tells the order it was put together in. */
function fileOf(size: number): Uint8Array {
    return new Uint8Array(size).map((_byte, i) => Math.floor(i / BYTES_CHUNK_MAX) + 1);
}

function reading(file: Uint8Array, options: { lastAlone?: boolean; longest?: number } = {}) {
    const machine = new FarMachine();
    const accepted: Uint8Array[] = [];
    const done = readPieces({
        size: file.byteLength,
        read: (offset, length) =>
            machine.ask(offset, () => ({ size: file.byteLength, offset, bytes: file.subarray(offset, offset + Math.min(length, options.longest ?? length)) })),
        accept: async (bytes) => void accepted.push(bytes),
        damaged: () => DAMAGED,
        lastAlone: options.lastAlone
    });
    done.catch(() => undefined);

    return { machine, done, bytes: () => Buffer.concat(accepted) };
}

describe('readPieces', () => {
    test('reads 64 pieces in a few round trips, and holds no more than 16 at a time', async () => {
        const file = fileOf(SIZE);
        const { machine, done, bytes } = reading(file);

        expect(await machine.answerAll()).toBeLessThanOrEqual(8);
        await done;
        expect(machine.most).toBeLessThanOrEqual(16);
        expect(bytes().equals(file)).toBe(true);
    });

    test('hands on in order what arrives out of order', async () => {
        const file = fileOf(SIZE + 5);
        const { machine, done, bytes } = reading(file);
        await machine.answerAll(true);
        await done;

        expect(bytes().equals(file)).toBe(true);
    });

    test('asks for the last piece only once every other one landed, for a machine that drops the file after it', async () => {
        const file = fileOf(SIZE);
        const { machine, done } = reading(file, { lastAlone: true });
        const last = SIZE - BYTES_CHUNK_MAX;

        for (await settle(); !machine.asked.includes(last); await settle()) {
            machine.onTheWay.shift()!.answer();
        }

        expect(machine.onTheWay.map((question) => question.offset)).toEqual([last]);
        await machine.answerAll();
        await done;
    });

    test('goes on from where a piece shorter than asked ended', async () => {
        const file = fileOf(4 * BYTES_CHUNK_MAX);
        const { machine, done, bytes } = reading(file, { longest: BYTES_CHUNK_MAX - 7 });
        await machine.answerAll();
        await done;

        expect(bytes().equals(file)).toBe(true);
    });

    test.each([
        ['names another size', { size: 1, offset: 0, bytes: new Uint8Array(4) }],
        ['names another offset', { size: 10, offset: 1, bytes: new Uint8Array(4) }],
        ['is empty', { size: 10, offset: 0, bytes: new Uint8Array() }],
        ['is longer than the file', { size: 10, offset: 0, bytes: new Uint8Array(11) }]
    ])('refuses a piece that %s', async (_name, piece) => {
        const accepted: Uint8Array[] = [];
        const read = readPieces({ size: 10, read: async () => piece, accept: async (bytes) => void accepted.push(bytes), damaged: () => DAMAGED });

        await expect(read).rejects.toBe(DAMAGED);
        expect(accepted).toEqual([]);
    });

    test('a piece that fails ends the read with nothing after it handed on or asked for', async () => {
        const { machine, done, bytes } = reading(fileOf(SIZE));
        await settle();
        const [first, second, third] = machine.onTheWay;
        const asked = machine.asked.length;
        second!.fail(new Error('gone'));
        third!.answer();
        await settle();
        expect(machine.asked).toHaveLength(asked);
        first!.answer();

        await expect(done).rejects.toThrow('gone');
        expect(bytes().byteLength).toBe(BYTES_CHUNK_MAX);
        expect(machine.asked).toHaveLength(asked);
    });

    test('a piece that fails after a short one ends the read', async () => {
        const { machine, done } = reading(fileOf(SIZE), { longest: BYTES_CHUNK_MAX - 7 });
        await settle();
        const asked = machine.asked.length;
        const [first, second, third] = machine.onTheWay;
        first!.answer();
        second!.fail(new Error('gone'));
        third!.answer();

        await expect(done).rejects.toThrow('gone');
        expect(machine.asked).toHaveLength(asked);
    });
});

function sending(file: Uint8Array) {
    const machine = new FarMachine();
    const sent: Uint8Array[] = [];
    const done = sendPieces({
        size: file.byteLength,
        load: async (offset, end) => file.subarray(offset, end),
        send: (offset, bytes) => {
            sent.push(bytes);

            return machine.ask(offset, () => undefined);
        }
    });
    done.catch(() => undefined);

    return { machine, done, bytes: () => Buffer.concat(sent) };
}

describe('sendPieces', () => {
    test('sends 64 pieces in order in a few round trips, with no more than 16 on their way', async () => {
        const file = fileOf(SIZE + 5);
        const { machine, done, bytes } = sending(file);

        expect(await machine.answerAll()).toBeLessThanOrEqual(9);
        await done;
        expect(machine.most).toBeLessThanOrEqual(16);
        expect(bytes().equals(file)).toBe(true);
    });

    test('sends nothing more when the first piece is refused', async () => {
        const { machine, done } = sending(fileOf(SIZE));
        await settle();
        expect(machine.asked).toEqual([0]);
        machine.onTheWay[0]!.fail(new Error('no place'));

        await expect(done).rejects.toThrow('no place');
        expect(machine.asked).toEqual([0]);
    });

    test('sends nothing more once a later piece failed', async () => {
        const { machine, done } = sending(fileOf(SIZE));
        await settle();
        machine.onTheWay.shift()!.answer();
        await settle();
        const asked = machine.asked.length;
        const [first, second] = machine.onTheWay;
        second!.fail(new Error('gone'));
        await settle();
        first!.answer();

        await expect(done).rejects.toThrow('gone');
        expect(machine.asked).toHaveLength(asked);
    });

    test('is not done while a piece is on its way, and fails with one that is lost at the end', async () => {
        const { machine, done } = sending(fileOf(3 * BYTES_CHUNK_MAX));
        await settle();
        machine.onTheWay.shift()!.answer();
        await settle();
        const [second, third] = machine.onTheWay;
        second!.answer();
        third!.fail(new Error('gone'));

        await expect(done).rejects.toThrow('gone');
    });
});
