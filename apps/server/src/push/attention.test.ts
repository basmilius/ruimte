import { expect, test } from 'bun:test';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { PushAttention } from './attention.ts';

test('read acknowledgments survive restarts and cannot clear a newer turn', () => {
    const folder = mkdtempSync(join(tmpdir(), 'ruimte-push-read-'));
    try {
        const path = join(folder, 'attention.json');
        const ledger = new PushAttention(path, () => 1000);
        const first = ledger.notify('agent');
        const second = ledger.notify('agent');
        expect(second.issuedAt).toBeGreaterThan(first.issuedAt);
        ledger.read('agent', first.issuedAt);
        expect(ledger.isRead('agent', first.issuedAt)).toBe(true);
        expect(ledger.isRead('agent', second.issuedAt)).toBe(false);
        expect(ledger.read('agent', second.issuedAt + 100)).toBeNull();
        const restored = new PushAttention(path, () => 1000);
        expect(restored.snapshot()).toEqual(ledger.snapshot());
        expect(restored.read('agent', first.issuedAt)).toBeNull();
        expect(restored.read('other-machine-node', first.issuedAt)).toBeNull();
    } finally {
        rmSync(folder, { recursive: true });
    }
});

test('marks start the first time a ledger runs on this version, and entries from before stay behind that moment', () => {
    const folder = mkdtempSync(join(tmpdir(), 'ruimte-push-marks-'));
    try {
        const path = join(folder, 'attention.json');
        // A ledger an older version wrote: entries, and nothing about marks.
        writeFileSync(path, JSON.stringify({ entries: [{ nodeId: 'old-turn', issuedAt: 500, readThrough: 0 }] }));
        let now = 1000;
        const updated = new PushAttention(path, () => now);
        expect(updated.marksFrom).toBe(1000);
        expect(updated.snapshot()[0]!.issuedAt).toBeLessThan(updated.marksFrom);
        now = 2000;
        expect(updated.notify('new-turn').issuedAt).toBeGreaterThanOrEqual(updated.marksFrom);
        // The moment is kept, so a later restart does not move it past what ended in between.
        expect(new PushAttention(path, () => 5000).marksFrom).toBe(1000);
    } finally {
        rmSync(folder, { recursive: true });
    }
});

test('the end of a turn is stamped, and later alerts and reads leave it', () => {
    const folder = mkdtempSync(join(tmpdir(), 'ruimte-push-finished-'));
    try {
        const path = join(folder, 'attention.json');
        let now = 1000;
        const ledger = new PushAttention(path, () => now);
        expect(ledger.notify('agent').finishedAt).toBeUndefined();
        expect(ledger.finish('unknown')).toBeNull();
        now = 2000;
        expect(ledger.notify('agent', true).finishedAt).toBe(2000);
        now = 3000;
        expect(ledger.notify('agent')).toMatchObject({ issuedAt: 3000, finishedAt: 2000 });
        expect(ledger.read('agent', 3000)!.finishedAt).toBe(2000);
        expect(new PushAttention(path, () => now).snapshot()[0]!.finishedAt).toBe(2000);
        now = 4000;
        expect(ledger.finish('agent')).toMatchObject({ issuedAt: 3000, readThrough: 3000, finishedAt: 4000 });
    } finally {
        rmSync(folder, { recursive: true });
    }
});

test('the moment a person read is kept, and a later turn leaves it until that is read', () => {
    let now = 1000;
    const ledger = new PushAttention(undefined, () => now);
    expect(ledger.notify('agent', true).readAt).toBeUndefined();
    now = 5000;
    expect(ledger.read('agent', 1000)).toMatchObject({ finishedAt: 1000, readAt: 5000 });
    now = 6000;
    expect(ledger.notify('agent', true)).toEqual({ nodeId: 'agent', issuedAt: 6000, readThrough: 1000, finishedAt: 6000, readAt: 5000 });
    now = 7000;
    expect(ledger.read('agent', 6000)).toMatchObject({ readAt: 7000 });
});

test('a ledger that will not read starts empty instead of keeping the daemon from starting', () => {
    const folder = mkdtempSync(join(tmpdir(), 'ruimte-push-broken-'));
    try {
        const path = join(folder, 'attention.json');
        writeFileSync(path, '{"entries":[{"nodeId":');
        const ledger = new PushAttention(path, () => 1000);
        expect(ledger.snapshot()).toEqual([]);
        expect(ledger.notify('agent').issuedAt).toBe(1000);
    } finally {
        rmSync(folder, { recursive: true });
    }
});
