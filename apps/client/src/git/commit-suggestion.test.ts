import { expect, test } from 'bun:test';
import { CommitSuggestion } from './commit-suggestion';

const untouched = { message: '', version: 0 };
const draft = { key: 'project', source: 'repo:staged-file', ...untouched };

test('a suggestion applies only to an untouched draft', () => {
    const flow = new CommitSuggestion();
    flow.observe(draft);
    const request = flow.begin();
    expect(flow.finish(request, untouched)).toBe('apply');
    flow.observe({ ...draft, message: 'My message' });
    expect(flow.finish(request, { message: 'My message', version: 0 })).toBe('offer');
    flow.observe(draft);
    expect(flow.finish(request, untouched)).toBe('offer');
});

test('changing staged files, projects, committing, cancelling and newer requests retire suggestions', () => {
    for (const next of [
        { ...draft, key: 'other' },
        { ...draft, source: 'repo:other-file' }
    ]) {
        const flow = new CommitSuggestion();
        flow.observe(draft);
        const request = flow.begin();
        flow.observe(next);
        expect(flow.finish(request, untouched)).toBe('stale');
    }
    const flow = new CommitSuggestion();
    flow.observe(draft);
    const first = flow.begin();
    const second = flow.begin();
    expect(flow.finish(first, untouched)).toBe('stale');
    flow.cancel();
    expect(flow.finish(second, untouched)).toBe('stale');
});

test('an old completion cannot retire a newer request, and even a reverted edit is protected', () => {
    const flow = new CommitSuggestion();
    flow.observe(draft);
    const old = flow.begin();
    flow.observe({ ...draft, source: 'other' });
    const current = flow.begin();
    expect(flow.finish(old, { message: 'Old', version: 1 })).toBe('stale');
    expect(flow.finish(current, untouched)).toBe('apply');
    expect(flow.finish(current, { message: '', version: 2 })).toBe('offer');
});
