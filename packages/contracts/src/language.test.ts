import { describe, expect, test } from 'bun:test';
import { REQUEST_SCHEMAS } from './index.ts';
import * as language from './language.ts';

describe('language wire', () => {
    test('released language methods pass the request table, while commands and version zero are refused', () => {
        const base = { projectId: 'p', path: 'src/a.ts', params: { position: { line: 0, character: 0 } } };
        const schema = REQUEST_SCHEMAS['language.request'].payload;
        // Released request methods remain accepted even when the production allowlist changes.
        for (const method of [
            'textDocument/completion',
            'completionItem/resolve',
            'textDocument/hover',
            'textDocument/signatureHelp',
            'textDocument/definition',
            'textDocument/declaration',
            'textDocument/typeDefinition',
            'textDocument/implementation',
            'textDocument/references',
            'textDocument/documentHighlight',
            'textDocument/documentSymbol',
            'textDocument/prepareRename',
            'textDocument/rename',
            'textDocument/codeAction',
            'codeAction/resolve',
            'textDocument/codeLens',
            'codeLens/resolve',
            'textDocument/formatting',
            'textDocument/rangeFormatting',
            'textDocument/onTypeFormatting',
            'textDocument/foldingRange',
            'textDocument/selectionRange',
            'textDocument/semanticTokens/full',
            'textDocument/semanticTokens/full/delta',
            'textDocument/semanticTokens/range',
            'textDocument/inlayHint',
            'inlayHint/resolve',
            'textDocument/prepareCallHierarchy',
            'callHierarchy/incomingCalls',
            'callHierarchy/outgoingCalls',
            'workspace/symbol',
            'textDocument/documentLink',
            'documentLink/resolve',
            'textDocument/documentColor',
            'textDocument/colorPresentation',
            'textDocument/linkedEditingRange',
            'textDocument/prepareTypeHierarchy',
            'typeHierarchy/supertypes',
            'typeHierarchy/subtypes',
            'textDocument/rangesFormatting',
            'textDocument/inlineCompletion',
            'textDocument/willSaveWaitUntil'
        ] as const) {
            expect(schema.parse({ ...base, method })).toEqual({ ...base, method });
            const payload = { ...base, method, version: 1, server: 'typescript' };
            expect(schema.parse(payload)).toEqual(payload);
        }
        expect(schema.safeParse({ ...base, method: 'workspace/executeCommand' }).success).toBe(false);
        expect(schema.safeParse({ ...base, method: 'textDocument/hover', version: 0 }).success).toBe(false);
    });

    test('a server of a person needs something to serve, and a language server id is a kind or a custom one', () => {
        const server = { name: 'Zig', command: 'zls', args: [], languages: [], patterns: [] };
        expect(language.CustomLanguageServerInputSchema.safeParse(server).success).toBe(false);
        expect(language.CustomLanguageServerInputSchema.safeParse({ ...server, patterns: ['*.zig'] }).success).toBe(true);
        expect(language.CustomLanguageServerInputSchema.safeParse({ ...server, languages: ['zig'], name: '  ' }).success).toBe(false);
        expect(language.LanguageServerIdSchema.safeParse('typescript').success).toBe(true);
        expect(language.LanguageServerIdSchema.safeParse('custom:abc').success).toBe(true);
        expect(language.LanguageServerIdSchema.safeParse('nonsense').success).toBe(false);
    });

    test('a shown document has a path or a url, never both and never neither', () => {
        const show = { projectId: 'p', server: 'css', title: 'CSS' };
        expect(language.LanguageShowEventSchema.safeParse({ ...show, path: 'a.css' }).success).toBe(true);
        expect(language.LanguageShowEventSchema.safeParse({ ...show, url: 'https://ruimte.app' }).success).toBe(true);
        expect(language.LanguageShowEventSchema.safeParse(show).success).toBe(false);
        expect(language.LanguageShowEventSchema.safeParse({ ...show, path: 'a.css', url: 'https://ruimte.app' }).success).toBe(false);
    });
});
