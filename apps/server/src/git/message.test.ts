import { describe, expect, test } from 'bun:test';
import { parseSuggestion } from './message.ts';

describe('the answer', () => {
    test('the JSON object is taken out of whatever was printed around it', () => {
        const output = 'Reading the patch.\n{"subject": "feat: add a thing", "body": "Because it was missing.\\n"}\nDone.';
        expect(parseSuggestion(output)).toEqual({ subject: 'feat: add a thing', body: 'Because it was missing.' });
    });

    test('a body the model left out is an empty one', () => {
        expect(parseSuggestion('{"subject": "fix: typo"}')).toEqual({ subject: 'fix: typo', body: '' });
    });

    test('a plain line is the subject, and nothing at all is nothing', () => {
        expect(parseSuggestion('chore: bump deps\n')).toEqual({ subject: 'chore: bump deps', body: '' });
        expect(parseSuggestion('   \n\n')).toBeNull();
    });

    test('JSON that does not parse is no message', () => {
        const broken = '{"subject": "fix: a", "body": "one\ntwo"}';
        expect(parseSuggestion(broken)).toBeNull();
        expect(parseSuggestion(`\`\`\`json\n${broken}\n\`\`\``)).toBeNull();
        expect(parseSuggestion(`Here is the message:\n${broken}`)).toBeNull();
    });
});
