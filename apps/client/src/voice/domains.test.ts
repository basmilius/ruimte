import { describe, expect, test } from 'bun:test';
import { voiceToolsFor } from '@ruimte/actions';
import { voiceDomainsFor } from '@/voice/domains';

const NOTHING = { sessions: false, content: false, pages: false, folder: false, repository: false };

describe('the domains Voice gets', () => {
    test('git needs a folder with a repository, and the rest follows what the project holds', () => {
        expect(voiceDomainsFor({ ...NOTHING, folder: true })).toContain('files');
        expect(voiceDomainsFor({ ...NOTHING, folder: true })).not.toContain('developer');
        expect(voiceDomainsFor({ ...NOTHING, repository: true })).not.toContain('developer');
        expect(voiceDomainsFor({ sessions: true, content: true, pages: true, folder: true, repository: true })).toEqual([
            'workspace',
            'views',
            'canvas',
            'layout',
            'communicate',
            'sessions',
            'plans',
            'agents',
            'projects',
            'developer',
            'files',
            'content',
            'pages',
            'machine'
        ]);
    });

    test('an ordinary project sends far less than every tool', () => {
        const full = JSON.stringify(voiceToolsFor(voiceDomainsFor({ sessions: true, content: true, pages: true, folder: true, repository: true }))).length;
        const plain = JSON.stringify(voiceToolsFor(voiceDomainsFor({ ...NOTHING, sessions: true, folder: true }))).length;
        expect(plain).toBeLessThan(full * 0.7);
    });
});
