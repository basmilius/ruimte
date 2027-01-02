import { Button, FormError, Input, Switch, useAsyncAction } from '@adecore/ui';
import { SettingsRow, SettingsSection } from '@adecore/ui/settings';
import { WorktreePortSettingsSchema, type WorktreePortSettings } from '@ruimte/contracts';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useProjectSettingsSubject } from '@/project/project-settings-subject';
import { submitOnEnter } from '@/surface/submit-on-enter';
import { presentFiles, useWorktreeFiles } from '@/worktrees/use-worktree-files';
import { useWorktreePort, type WorktreePort } from '@/worktrees/use-worktree-port';
import { WorktreeFilesPicker } from '@/worktrees/WorktreeFilesPicker';

/* What a new worktree of the project starts with on its machine. */
export function ProjectWorktreesPane() {
    const { t } = useTranslation(['shell', 'common']);
    const { project, endpointId } = useProjectSettingsSubject();
    const files = useWorktreeFiles(endpointId, project.projectId);
    const port = useWorktreePort(endpointId, project.projectId);
    const { busy, failure, run } = useAsyncAction(t('worktreeFiles.failed'));

    if (files === null) {
        return (
            <SettingsSection>
                <SettingsRow muted label={t('projectSettings.worktrees.unsupported')} />
            </SettingsSection>
        );
    }

    const { result } = files;
    const chosen = result?.choice?.files ?? [];
    const present = result === null ? [] : presentFiles(result);
    const nothing = result !== null && result.files.length === 0 && chosen.length === 0;

    return (
        <SettingsSection>
            {failure !== null && <FormError className="break-words">{failure}</FormError>}
            {files.unread !== null && <FormError className="break-words">{files.unread}</FormError>}
            {nothing ? (
                <SettingsRow muted label={t('worktreeFiles.none')} />
            ) : (
                <SettingsRow
                    searchId="worktrees.files"
                    label={t('projectSettings.worktrees.files')}
                    description={
                        present.length === 0
                            ? t('worktreeFiles.copiesNone')
                            : t('projectSettings.worktrees.chosen', { count: present.length, files: present.join(', ') })
                    }
                    control={
                        files.editing ? undefined : (
                            <Button size="sm" variant="secondary" disabled={busy || result === null} onClick={files.edit}>
                                {t('projectSettings.worktrees.choose')}
                            </Button>
                        )
                    }
                />
            )}
            {files.editing && result !== null && (
                <div>
                    <WorktreeFilesPicker files={files} result={result} />
                    <div className="mt-2 flex justify-end gap-2">
                        <Button size="sm" disabled={busy} onClick={files.cancel}>
                            {t('common:action.cancel')}
                        </Button>
                        <Button size="sm" variant="primary" disabled={busy} onClick={() => void run(files.save)}>
                            {t('common:action.save')}
                        </Button>
                    </div>
                </div>
            )}
            {port !== null && port.result !== null && <PortRows port={port} settings={port.result} />}
            <SettingsRow
                searchId="worktrees.peers"
                label={t('projectSettings.worktrees.peers')}
                description={t('projectSettings.worktrees.peersNote')}
                control={
                    <Switch
                        checked={result?.choice?.peers ?? false}
                        disabled={busy || chosen.length === 0}
                        label={t('projectSettings.worktrees.peers')}
                        onCheckedChange={(on) => void run(() => files.setPeers(on))}
                    />
                }
            />
        </SettingsSection>
    );
}

/* Whether each worktree gets a port of its own, and the variable its launches read it from. */
function PortRows({ port, settings }: { port: WorktreePort; settings: WorktreePortSettings }) {
    const { t } = useTranslation('shell');
    const { busy, failure, run } = useAsyncAction(t('worktreePort.failed'));
    const [draft, setDraft] = useState<string | null>(null);
    const variable = (draft ?? settings.variable).trim();
    const valid = WorktreePortSettingsSchema.shape.variable.safeParse(variable).success;

    const keep = (): void => {
        if (valid && !busy && variable !== settings.variable) {
            void run(() => port.save({ on: settings.on, variable }));
        }
    };

    return (
        <>
            {failure !== null && <FormError className="break-words">{failure}</FormError>}
            <SettingsRow
                searchId="worktrees.port"
                label={t('projectSettings.worktrees.port')}
                description={t('projectSettings.worktrees.portNote')}
                control={
                    <Switch
                        checked={settings.on}
                        disabled={busy}
                        label={t('projectSettings.worktrees.port')}
                        onCheckedChange={(on) => void run(() => port.save({ on, variable: settings.variable }))}
                    />
                }
            />
            <SettingsRow
                searchId="worktrees.portVariable"
                label={t('projectSettings.worktrees.portVariable')}
                description={t(valid ? 'projectSettings.worktrees.portVariableNote' : 'projectSettings.worktrees.portVariableInvalid')}
                control={
                    <Input
                        mono
                        className="w-32"
                        aria-label={t('projectSettings.worktrees.portVariable')}
                        aria-invalid={!valid}
                        value={draft ?? settings.variable}
                        disabled={busy || !settings.on}
                        spellCheck={false}
                        onChange={(e) => setDraft(e.target.value)}
                        onBlur={keep}
                        onKeyDown={submitOnEnter(keep)}
                    />
                }
            />
        </>
    );
}
