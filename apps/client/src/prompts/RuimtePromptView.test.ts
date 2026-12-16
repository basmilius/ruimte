import { describe, expect, test } from 'bun:test';
import { emptyPromptDraft } from '@adecore/agents-react/prompts';
import type { SecretRequest } from '@ruimte/contracts';
import i18next from 'i18next';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { I18nextProvider } from 'react-i18next';
import { computerPrompt, secretPrompt, type RuimtePrompt } from '@/prompts/ruimte-prompts';
import { RuimtePromptView } from '@/prompts/RuimtePromptView';

const RISK = 'In Ruimte an agent can do anything you can, at your own risk.';

function computerCard(bundleId: string, name: string): string {
    return rendered(
        computerPrompt('chat-1', {
            requestId: 'computer-1',
            nodeId: 'chat-1',
            surface: 'chat',
            nodeTitle: 'Docs',
            projectId: 'p1',
            projectName: 'Ruimte',
            app: { name, bundleId },
            command: 'state',
            createdAt: 7,
            expiresAt: 600_007
        })
    );
}

function rendered(prompt: RuimtePrompt): string {
    return renderToStaticMarkup(
        createElement(
            I18nextProvider,
            { i18n: i18next },
            createElement(RuimtePromptView, {
                prompt,
                props: {
                    subject: { kind: 'host', nodeId: 'chat-1', prompt },
                    draft: emptyPromptDraft(),
                    onDraft: () => undefined,
                    onAction: () => undefined,
                    more: 0,
                    hasDraft: false,
                    denyReason: false,
                    disabled: false,
                    sending: false,
                    error: null
                }
            })
        )
    );
}

describe('a computer use card', () => {
    test('says that letting an agent into Ruimte itself is at your own risk, packaged and dev', () => {
        expect(computerCard('app.ruimte.desktop', 'Ruimte')).toContain(RISK);
        expect(computerCard('app.ruimte.desktop.dev', 'Ruimte Dev')).toContain(RISK);
    });

    test('says nothing of the kind for another app', () => {
        expect(computerCard('com.example.textedit', 'TextEdit')).not.toContain(RISK);
    });
});

describe('a secret card for files', () => {
    const files: SecretRequest = {
        requestId: 'secret-1',
        nodeId: 'chat-1',
        projectId: 'p1',
        delivery: 'file',
        label: 'Deploy token',
        reason: 'The deploy script pushes the build',
        replaces: false,
        lifetimes: ['day', 'threeDays', 'week', 'month', 'forever'],
        createdAt: 9,
        expiresAt: 900_009
    };

    test('offers how long the file stays, a day unless the person picks another', () => {
        const card = rendered(secretPrompt('m1', 'chat-1', files));

        expect(card).toContain('Kept out of chat, in a private file this agent&#x27;s commands can read<');
        expect(card).toContain('Keep for 1 day');
    });

    test('says a day and offers nothing on a machine from before lifetimes', () => {
        const card = rendered(secretPrompt('m1', 'chat-1', { ...files, lifetimes: undefined }));

        expect(card).toContain('can read for 24 hours');
        expect(card).not.toContain('Keep for');
    });
});
