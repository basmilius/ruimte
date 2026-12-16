import { Button, Dialog, Field, FormError, Icon, IconPicker, Input, SectionLabel, useAsyncAction } from '@adecore/ui';
import { MAX_TITLE_LENGTH } from '@ruimte/actions';
import type { ProjectIconChoice, ProjectView } from '@ruimte/contracts';
import { ImageMinus, ImageUp } from 'lucide-react';
import { useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { renameViewAction } from '@/action-port/person-actions';
import { ICON_ACCEPT, iconUploadOf } from '@/project/icon-upload';
import { useProjectIconGroups } from '@/project/use-project-icon-groups';
import { ViewGlyph } from '@/project/ViewGlyph';
import { useEndpointId } from '@/state/current-endpoint';
import { viewGlyphOf } from '@/surface/cell-view';
import { resetTitle } from '@/surface/nodes/node-host';
import { PROJECT_ICON_KEYWORDS } from '@/surface/project-icons';
import { submitOnEnter } from '@/surface/submit-on-enter';
import { useMachineAnswers } from '@/transport/features';
import { pickViewSymbol, setViewImageAction } from '@/views/view-image';

/*
 * What one view is called and what it wears, the two together the way a project holds them. The mark
 * is written on every click, since a grid of icons only reads when it answers; the name waits for
 * the button, because half a name is not a name.
 */
export function ViewSettingsDialog({ view, onClose }: { view: ProjectView; onClose(): void }) {
    const { t } = useTranslation(['shell', 'common']);
    const glyph = viewGlyphOf(view);
    const chosen = glyph.icon;
    const given = view.name ?? '';
    const [name, setName] = useState(given);
    const iconGroups = useProjectIconGroups();
    const fileRef = useRef<HTMLInputElement>(null);
    // A machine from before view images would refuse the request, so it never gets the buttons.
    const images = useMachineAnswers(useEndpointId(), 'project.setViewImage');
    const { busy, failure, run, fail } = useAsyncAction(t('viewImage.failed'));

    const pick = (icon: ProjectIconChoice | null): void => void pickViewSymbol(view.id, icon);

    const pickFile = async (file: File | undefined): Promise<void> => {
        if (!file) {
            return;
        }
        await run(async () => {
            const upload = await iconUploadOf(file);
            if ('refused' in upload) {
                fail(t('viewImage.tooLarge'));
                return;
            }
            await setViewImageAction(view.id, upload);
        });
    };

    const save = (): void => {
        const typed = name.trim();
        if (typed !== given) {
            // An empty field is not a name: the view goes back to the one its own source gives it.
            if (typed === '') {
                resetTitle(view.id);
            } else {
                renameViewAction(view.id, typed);
            }
        }
        onClose();
    };

    return (
        <>
            <Dialog.Title>{t('viewSettings.title')}</Dialog.Title>

            <Field label={t('viewSettings.name')} hint={t('viewSettings.nameHint')} className="mt-4">
                <Input
                    autoFocus
                    aria-label={t('viewSettings.nameLabel')}
                    maxLength={MAX_TITLE_LENGTH}
                    value={name}
                    onChange={(event) => setName(event.target.value)}
                    onKeyDown={submitOnEnter(save)}
                />
            </Field>

            <SectionLabel render={<div />} className="mt-5 mb-1.5">
                {t('common:icon.label')}
            </SectionLabel>
            <div className="flex items-center gap-3">
                <ViewGlyph {...glyph} size={20} />
                <div className="flex min-w-0 flex-col">
                    <span className="truncate text-sm text-text">{name.trim() === '' ? given : name}</span>
                    <span className="truncate text-sm text-text-faint">
                        {glyph.image ? t('viewIcon.image') : chosen ? t('viewIcon.pickedHere') : t('viewIcon.defaultForKind')}
                    </span>
                </div>
            </div>

            {images && (
                <div className="mt-3 flex items-center gap-2">
                    <Button size="sm" disabled={busy} onClick={() => fileRef.current?.click()}>
                        <Icon icon={ImageUp} size={12} /> {t('viewImage.choose')}
                    </Button>
                    {glyph.image && (
                        <Button size="sm" disabled={busy} onClick={() => void run(() => setViewImageAction(view.id, null))}>
                            <Icon icon={ImageMinus} size={12} /> {t('viewImage.remove')}
                        </Button>
                    )}
                    <input
                        ref={fileRef}
                        type="file"
                        accept={ICON_ACCEPT}
                        className="hidden"
                        data-view-image-input
                        onChange={(event) => {
                            const file = event.target.files?.[0];

                            event.target.value = '';
                            void pickFile(file);
                        }}
                    />
                </div>
            )}
            {failure && <FormError className="mt-2 break-words">{failure}</FormError>}

            <IconPicker
                icons={iconGroups}
                keywords={PROJECT_ICON_KEYWORDS}
                rows={7}
                value={chosen?.value ?? null}
                label={t('common:icon.symbol')}
                className="mt-4"
                onValueChange={(icon) => pick({ kind: 'lucide', value: icon as ProjectIconChoice['value'] })}
                onClear={() => pick(null)}
            />

            <div className="mt-4 flex items-center justify-end">
                <Button variant="primary" onClick={save}>
                    {t('common:action.done')}
                </Button>
            </div>
        </>
    );
}
