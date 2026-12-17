import { describe, expect, test } from 'bun:test';
import { SUGGESTED_TITLE_LIMIT } from '@adecore/agent-contracts/agent';
import { deriveNodeTitle, suggestedTitleFor } from './node-title.ts';

describe('suggestedTitleFor', () => {
    test('replaces a title nobody named and one the session derived, never a name a person gave', () => {
        expect(suggestedTitleFor({ title: 'Chat' }, 'Fix the flaky test')).toBe('Fix the flaky test');
        expect(suggestedTitleFor({ title: 'Why does the test fail on…', titleSource: 'auto' }, 'Fix the flaky test')).toBe('Fix the flaky test');
        expect(suggestedTitleFor({ title: 'Mine', titleSource: 'user' }, 'Fix the flaky test')).toBeNull();
    });

    test('answers null for no suggestion and for the title the node already has, so nothing is written twice', () => {
        expect(suggestedTitleFor({ title: 'Chat' }, undefined)).toBeNull();
        expect(suggestedTitleFor({ title: 'Chat' }, '   ')).toBeNull();
        expect(suggestedTitleFor({ title: 'Fix the flaky test', titleSource: 'auto' }, ' Fix the  flaky test ')).toBeNull();
    });

    test('flattens and caps what the model wrote', () => {
        expect(suggestedTitleFor({ title: 'Chat' }, 'Two\nlines')).toBe('Two lines');
        expect(suggestedTitleFor({ title: 'Chat' }, 'x'.repeat(200))).toHaveLength(SUGGESTED_TITLE_LIMIT);
        // An emoji across the limit goes whole, never half of it.
        expect(suggestedTitleFor({ title: 'Chat' }, `${'x'.repeat(SUGGESTED_TITLE_LIMIT - 1)}😀`)).toBe('x'.repeat(SUGGESTED_TITLE_LIMIT - 1));
    });
});

describe('deriveNodeTitle', () => {
    test('takes the first line and leaves the rest of the prompt alone', () => {
        expect(deriveNodeTitle('Fix the flaky test\n\nIt fails on CI only')).toBe('Fix the flaky test');
        expect(deriveNodeTitle('\n\nthe second line is the first with words\nand a third')).toBe('the second line is the first with words');
        expect(deriveNodeTitle('   Fix   the\tflaky   test   ')).toBe('Fix the flaky test');
    });

    test('names a skill Ruimte ships by its title, and leaves any other dollar word as it is', () => {
        expect(deriveNodeTitle('Maak een $ruimte-design van de loginpagina')).toBe('Maak een $design van de loginpagina');
        expect(deriveNodeTitle('$ruimte-design (sign up) and $ruimte-designer')).toBe('$design (sign up) and $designer');
        expect(deriveNodeTitle('Use a$ruimte-design or $ruimte-design:x')).toBe('Use a$ruimte-design or $ruimte-design:x');
    });

    test('reads the label of an attached file as the words of its pill, and one a person escaped as they typed it', () => {
        expect(deriveNodeTitle('What is in [Image #1] and [File #1]?')).toBe('What is in Image 1 and File 1');
        expect(deriveNodeTitle('Make `[Image #1]` look like [File #2]')).toBe('Make `Image 1` look like File 2');
        expect(deriveNodeTitle('[Image #1] [Image #2]\nWhat changed between these?')).toBe('Image 1 Image 2');
        expect(deriveNodeTitle('Why does \\[Image #1] show in the title')).toBe('Why does [Image #1] show in the title');
        expect(deriveNodeTitle('[Image #0] and [File #1000] stay')).toBe('[Image #0] and [File #1000] stay');
        expect(deriveNodeTitle('[Image #1]')).toBe('Image 1');
    });

    test('drops the punctuation a sentence ends on', () => {
        expect(deriveNodeTitle('Why does the daemon restart?')).toBe('Why does the daemon restart');
        expect(deriveNodeTitle('Ship it!!!')).toBe('Ship it');
        expect(deriveNodeTitle('Read apps/server/src/main.ts,')).toBe('Read apps/server/src/main.ts');
    });

    test('cuts a long line on a word boundary and marks the cut', () => {
        const title = deriveNodeTitle('Rewrite the session manager so a dead CLI process is noticed by the daemon');
        expect(title).toBe('Rewrite the session manager so a dead CLI…');
        expect(title!.length).toBeLessThanOrEqual(49);
    });

    test('cuts a long word where the limit falls', () => {
        expect(deriveNodeTitle(`Fix ${'a'.repeat(80)}`)).toBe(`Fix ${'a'.repeat(44)}…`);
    });

    test('ends a cut on a whole character', () => {
        expect(deriveNodeTitle(`a${'😀'.repeat(30)}`)).toBe(`a${'😀'.repeat(23)}…`);
    });

    test('answers null when nothing readable is left', () => {
        expect(deriveNodeTitle('')).toBeNull();
        expect(deriveNodeTitle('\n  \n')).toBeNull();
        expect(deriveNodeTitle('  ...  ')).toBeNull();
    });
});
