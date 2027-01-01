import { Button, Field, FormError, Icon, Input } from '@adecore/ui';
import { isLoopbackBrowserUrl } from '@ruimte/contracts';
import type { BrowserSignInRequest } from '@ruimte/desktop-bridge';
import { KeyRound } from 'lucide-react';
import { useEffect, useRef, useState, type FormEvent } from 'react';
import { createPortal } from 'react-dom';
import { useTranslation } from 'react-i18next';
import { prettyUrl } from '@/browser/pretty-url';
import { browserRegistry, useBrowserRow } from '@/clients/browser/registry';
import { useEndpointId } from '@/state/current-endpoint';
import { endpointKey } from '@/state/keys';

/* Asks for the name and password a page's server wants, over the page in its parked host, as a page that did not load is. */
export function BrowserSignInPlate({ id, focused }: { id: string; focused: boolean }) {
    const request = useBrowserRow(id, (row) => row?.signIn ?? null);
    const key = endpointKey(useEndpointId(), id);
    const host = request === null ? null : (browserRegistry.get(key)?.parentElement ?? null);

    if (request === null || host === null) {
        return null;
    }

    return createPortal(<SignInForm key={request.id} pageKey={key} request={request} focused={focused} />, host);
}

function SignInForm({ pageKey, request, focused }: { pageKey: string; request: BrowserSignInRequest; focused: boolean }) {
    const { t } = useTranslation('canvas');
    const [username, setUsername] = useState('');
    const [password, setPassword] = useState('');
    const nameRef = useRef<HTMLInputElement>(null);
    const insecure = request.origin.startsWith('http://') && !isLoopbackBrowserUrl(request.origin);

    // An agent can bring the page here too, so the form takes the keyboard only when nothing else has it.
    useEffect(() => {
        const active = document.activeElement;

        if (focused && (active === null || active === document.body || active === browserRegistry.get(pageKey))) {
            nameRef.current?.focus();
        }
    }, [focused, pageKey]);

    const submit = (event: FormEvent): void => {
        event.preventDefault();
        browserRegistry.answerSignIn(pageKey, { username, password });
    };

    return (
        <div className="absolute inset-0 z-10 flex items-center justify-center overflow-auto bg-bg p-4">
            <form
                onSubmit={submit}
                aria-label={t('browser.signIn.title', { address: prettyUrl(request.origin) })}
                className="m-auto flex w-full max-w-[280px] flex-col gap-3"
            >
                <div className="flex flex-col items-center gap-2 text-center">
                    <Icon icon={KeyRound} size={20} className="text-text-faint" />
                    <p className="text-sm font-medium break-all text-text">{t('browser.signIn.title', { address: prettyUrl(request.origin) })}</p>
                    {insecure && <p className="text-xs text-text-muted">{t('browser.signIn.insecure')}</p>}
                </div>
                <Field label={t('browser.signIn.username')}>
                    <Input
                        ref={nameRef}
                        value={username}
                        onChange={(event) => setUsername(event.target.value)}
                        autoComplete="off"
                        autoCapitalize="off"
                        spellCheck={false}
                    />
                </Field>
                <Field label={t('browser.signIn.password')}>
                    <Input type="password" value={password} onChange={(event) => setPassword(event.target.value)} autoComplete="off" />
                </Field>
                {request.again && <FormError>{t('browser.signIn.again')}</FormError>}
                <div className="flex justify-end gap-2">
                    <Button size="sm" onClick={() => browserRegistry.answerSignIn(pageKey, null)}>
                        {t('common:action.cancel')}
                    </Button>
                    <Button type="submit" size="sm" variant="primary">
                        {t('browser.signIn.submit')}
                    </Button>
                </div>
            </form>
        </div>
    );
}
