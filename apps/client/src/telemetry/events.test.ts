import { describe, expect, test } from 'bun:test';
import { createDailyDedupe, createScrubber } from '@ruimte/telemetry';
import { memoryStorage } from '../../testing/memory-storage';
import { CLIENT_TAGS, connectionEvent, invalidField, storageDedupeStore } from './events';

describe('connectionEvent', () => {
    test('a drop names the link, the kind of machine and the close code, and groups by them', () => {
        expect(connectionEvent({ kind: 'dropped', code: 1006, machine: 'local', link: 'socket' })).toEqual({
            message: 'The socket link to a local machine dropped (1006)',
            level: 'error',
            fingerprint: ['connection-dropped', 'local', 'socket', '1006'],
            tags: { problem: 'connection-dropped', machine: 'local', link: 'socket', close_code: '1006' }
        });
        expect(connectionEvent({ kind: 'dropped', code: null, machine: 'remote', link: 'direct' }).tags.close_code).toBe('none');
    });

    test('a timeout carries the request type and nothing of its payload, and timeouts of different requests on one link are one issue', () => {
        const open = connectionEvent({ kind: 'timeout', request: 'project.open', machine: 'local', link: 'socket' });
        const list = connectionEvent({ kind: 'timeout', request: 'project.list', machine: 'local', link: 'socket' });
        expect(open.tags).toEqual({ problem: 'request-timeout', machine: 'local', link: 'socket', request: 'project.open' });
        expect(open.fingerprint).toEqual(['request-timeout', 'local', 'socket']);
        expect(list.fingerprint).toEqual(open.fingerprint);
        expect(list.message).toBe('A request to a local machine got no answer in time');
    });

    test('a refusal at the protocol check is information, not an error', () => {
        expect(connectionEvent({ kind: 'refused', mismatch: 'daemon-older', machine: 'remote', link: 'direct' }).level).toBe('info');
    });

    test('an event that failed validation groups by its type and keeps it through the scrubber', () => {
        const event = connectionEvent({ kind: 'unread', frame: { kind: 'invalid-event', event: 'chat.status' }, machine: 'remote', link: 'direct' });
        expect(event.fingerprint).toEqual(['invalid-event', 'chat.status']);
        expect(createScrubber({ tags: CLIENT_TAGS }).scrubEvent(event)?.tags).toEqual({
            problem: 'invalid-event',
            machine: 'remote',
            link: 'direct',
            event: 'chat.status'
        });
    });

    test('the field that failed goes through the scrubber, without indexes or a record key that may be a path or an id', () => {
        const field = invalidField([{ code: 'too_big', path: ['status', 'files', 1200, '/Users/someone/repo', 'p-1', 'path'] }]);
        const event = connectionEvent({ kind: 'unread', frame: { kind: 'invalid-event', event: 'git.status', ...field }, machine: 'local', link: 'socket' });
        expect(event.fingerprint).toEqual(['invalid-event', 'git.status']);
        expect(createScrubber({ tags: CLIENT_TAGS }).scrubEvent(event)?.tags).toMatchObject({ field: 'status.files.*.*.path', issue: 'too_big' });
        expect(invalidField([{ code: 'invalid_type', path: [] }])).toEqual({ field: '(root)', issue: 'invalid_type' });
        expect(invalidField([])).toEqual({});
    });

    test('a reply of a newer machine read in part is information, grouped by its type, with its counts through the scrubber', () => {
        const event = connectionEvent({
            kind: 'degraded',
            frame: { request: 'chat.attach' },
            members: 5,
            dropped: 1,
            words: 0,
            machine: 'local',
            link: 'socket'
        });
        expect(event.level).toBe('info');
        expect(event.fingerprint).toEqual(['newer-machine', 'chat.attach']);
        expect(createScrubber({ tags: CLIENT_TAGS }).scrubEvent(event)?.tags).toEqual({
            problem: 'newer-machine',
            machine: 'local',
            link: 'socket',
            request: 'chat.attach',
            members: '5',
            dropped: '1',
            words: '0'
        });
    });

    test('keeps every tag through the scrubber of the client', () => {
        const event = connectionEvent({ kind: 'refused', mismatch: 'daemon-older', machine: 'remote', link: 'direct' });
        const withUrl: { tags: Record<string, string> } = { ...event, tags: { ...event.tags, url: 'https://station.ruimte.app/x' } };
        const scrubbed = createScrubber({ tags: CLIENT_TAGS }).scrubEvent(withUrl);
        expect(scrubbed?.tags).toEqual(event.tags);
    });
});

describe('storageDedupeStore', () => {
    test('lets an error out once a day across every window of the app', () => {
        const storage = memoryStorage();
        const first = createDailyDedupe({ store: storageDedupeStore(() => storage), now: () => 0 });
        const second = createDailyDedupe({ store: storageDedupeStore(() => storage), now: () => 1000 });
        const event = connectionEvent({ kind: 'timeout', request: 'session.list', machine: 'local', link: 'socket' });
        expect(first.admit(event)).toBe(true);
        expect(second.admit(event)).toBe(false);
        expect(storage.values.size).toBe(1);
    });

    test('a page without storage still reports', () => {
        const dedupe = createDailyDedupe({
            store: storageDedupeStore(() => {
                throw new Error('storage is blocked');
            })
        });
        expect(dedupe.admit({ message: 'x' })).toBe(true);
    });
});
