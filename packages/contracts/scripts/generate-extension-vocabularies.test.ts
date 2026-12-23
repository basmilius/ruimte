import { describe, expect, test } from 'bun:test';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { errorCodesOf, render, slotNamesOf, uiNamesOf } from './generate-extension-vocabularies.ts';

const EXTENSION = join(import.meta.dir, '../../extension');
const client = readFileSync(join(EXTENSION, 'client.d.ts'), 'utf8');
const project = readFileSync(join(EXTENSION, 'project.d.ts'), 'utf8');
const ui = readFileSync(join(EXTENSION, 'ui.d.ts'), 'utf8');

describe('the vocabularies read from the .d.ts of @ruimte/extension', () => {
    test('name each error code once', () => {
        const codes = errorCodesOf(project);

        expect(codes.length).toBeGreaterThan(5);
        expect(new Set(codes).size).toBe(codes.length);
    });

    test('name each slot once', () => {
        const slots = slotNamesOf(client);

        expect(slots.length).toBeGreaterThan(30);
        expect(new Set(slots).size).toBe(slots.length);
    });

    test('name the components of ui one by one, without their types', () => {
        const names = uiNamesOf(ui);

        expect(names).toContain('Button');
        expect(names).toContain('SettingsRow');
        expect(names.some((name) => name.startsWith('type ') || name.endsWith('Props'))).toBe(false);
        expect(uiNamesOf('export interface AProps {}\nexport function A(props: AProps): null;\nexport const b: string;\n')).toEqual(['A', 'b']);
    });

    test('are what the generated file holds', () => {
        expect(readFileSync(join(import.meta.dir, '../src/extension-vocabularies.generated.ts'), 'utf8')).toBe(
            render(errorCodesOf(project), slotNamesOf(client), uiNamesOf(ui))
        );
    });
});
