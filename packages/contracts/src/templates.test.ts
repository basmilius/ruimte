import { describe, expect, test } from 'bun:test';
import { PersonalTemplatesFileSchema, ProjectTemplatesFileSchema, TemplateSavePayloadSchema } from './templates.ts';

const live = { key: 'log', body: 'console.log($0);', languages: ['javascript'] };

describe('the template requests', () => {
    test('a client cannot set the mark of an agent', () => {
        const parsed = TemplateSavePayloadSchema.parse({
            scope: 'personal',
            revision: 0,
            kind: 'live',
            template: { ...live, addedBy: { kind: 'agent', chatId: 'chat', at: 1 } }
        });

        expect(parsed.template).not.toHaveProperty('addedBy');
    });
});

describe('the template files', () => {
    test('a key of a later release is kept when the file is read', () => {
        const file = { version: 1, live: [], later: { a: 1 }, settings: { postfix: true, laterSwitch: 1 } };

        expect(PersonalTemplatesFileSchema.parse(file)).toEqual(file);
        expect(ProjectTemplatesFileSchema.parse({ version: 1, later: true })).toEqual({ version: 1, later: true });
    });
});
