import { CloseButton, Dialog, Field, Input, PromptDialog, ScrollArea, Select } from '@adecore/ui';
import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { removeOverlay, useHostDialog, useOverlays, type OpenOverlay } from '@/extensions/host/host-dialog-state';

function ChoiceBody({ choices, value, onChange }: { choices: readonly string[]; value: string; onChange: (value: string) => void }) {
    return <Select value={value} label="" items={choices.map((label, index) => ({ value: String(index), label }))} onValueChange={onChange} />;
}

/*
 * One overlay in Ruimte's own format: its header with the title and a way out, and the extension's body under it.
 * It starts closed for a frame, since a dialog that mounts open has nothing to animate from.
 */
function HostOverlay({ overlay, nested }: { overlay: OpenOverlay; nested: boolean }) {
    const { t } = useTranslation('common');
    const [entered, setEntered] = useState(false);

    useEffect(() => {
        const frame = requestAnimationFrame(() => setEntered(true));

        return () => cancelAnimationFrame(frame);
    }, []);

    return (
        <Dialog.Root
            open={entered && !overlay.closing}
            onOpenChange={() => overlay.close()}
            onOpenChangeComplete={(open) => {
                if (!open && overlay.closing) {
                    removeOverlay(overlay.key);
                }
            }}
        >
            {/* `Dialog.Popup` sizes only `sm`; any other popup is as wide as its class says, so the default overlay names its own. */}
            <Dialog.Popup
                {...(overlay.size === undefined ? {} : { size: overlay.size })}
                nested={nested}
                className={`flex max-h-[80vh] flex-col ${overlay.size === undefined ? 'w-[560px] max-w-[calc(100vw-48px)] p-5' : ''}`}
            >
                <header className="mb-3 flex shrink-0 items-center gap-2">
                    <Dialog.Title className="min-w-0 grow truncate">{overlay.title}</Dialog.Title>
                    <CloseButton label={t('action.close')} onClick={() => overlay.close()} />
                </header>
                <ScrollArea className="grow">
                    <overlay.component params={overlay.params} close={overlay.close} />
                </ScrollArea>
            </Dialog.Popup>
        </Dialog.Root>
    );
}

/* What an extension opens over the app, in Ruimte's own dialog so Escape, focus and the backdrop work as anywhere. */
export function HostOverlays() {
    const open = useOverlays((state) => state.open);

    return open.map((overlay, index) => <HostOverlay key={overlay.key} overlay={overlay} nested={index > 0} />);
}

/* The dialogs of Ruimte for what an extension asks, so it never falls back on the browser's own. */
export function HostDialogs() {
    const { t } = useTranslation('common');
    const request = useHostDialog((state) => state.request);
    // What was picked and typed, for the question it was meant for, so the next question starts from its own.
    const [choice, setChoice] = useState<{ request: object | null; at: string }>({ request: null, at: '0' });
    const [typed, setTyped] = useState<{ request: object | null; value: string }>({ request: null, value: '' });

    if (request === null) {
        return null;
    }

    const picked = choice.request === request ? choice.at : '0';
    // `PromptDialog` has no hidden field, so a masked question draws its own input as the body.
    const masked = request.field?.masked === true;
    const { masked: _masked, ...field } = request.field ?? {};
    const secret = typed.request === request ? typed.value : (field.initial ?? '');

    const confirmSecret = (): void => {
        if (secret.trim() !== '') {
            request.answer(secret.trim());
        }
    };

    return (
        <PromptDialog
            open
            title={request.title}
            {...(request.body === undefined ? {} : { description: request.body })}
            {...(request.field === undefined || masked ? {} : { field: { ariaLabel: request.title, ...field } })}
            confirmLabel={request.confirm ?? t('action.ok')}
            danger={request.danger === true}
            confirmDisabled={masked && secret.trim() === ''}
            onConfirm={(value) => (masked ? confirmSecret() : request.answer(request.choices === undefined ? value : picked))}
            onOpenChange={() => request.answer(null)}
        >
            {request.choices !== undefined && <ChoiceBody choices={request.choices} value={picked} onChange={(at) => setChoice({ request, at })} />}
            {masked && (
                <Field className="mt-4">
                    <Input
                        autoFocus
                        type="password"
                        autoComplete="off"
                        aria-label={request.title}
                        spellCheck={false}
                        placeholder={field.placeholder}
                        value={secret}
                        onChange={(event) => setTyped({ request, value: event.target.value })}
                        onKeyDown={(event) => {
                            // Whatever listens on the window has keys of its own, and a key may hold any of them.
                            event.stopPropagation();

                            if (event.key === 'Enter') {
                                event.preventDefault();
                                confirmSecret();
                            }
                        }}
                    />
                </Field>
            )}
        </PromptDialog>
    );
}
