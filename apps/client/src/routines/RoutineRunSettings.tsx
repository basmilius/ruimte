import { useAccountColorId, usePlannedAccountChoice } from '@adecore/agents-react/chat';
import { RunSettings } from '@adecore/agents-react/chat/ui';
import type { AgentKind, ModelSelection, ProviderInfo, RuntimeMode } from '@ruimte/contracts';
import clsx from 'clsx';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useAccountTrouble, useRoutineAccountRule, type RunChange } from '@/routines/run-choice';

interface RoutineRunSettingsProps {
    endpointId: string;
    projectId: string;
    providers: ProviderInfo[];
    provider: AgentKind;
    selection: ModelSelection;
    mode: RuntimeMode;
    account: string | undefined;
    disabled?: boolean;
    onChange(change: RunChange): void;
}

/* The composer's pill for the runs of a routine: its model with the options, its mode and its account. */
export function RoutineRunSettings({
    endpointId,
    projectId,
    providers,
    provider,
    selection,
    mode,
    account,
    disabled = false,
    onChange
}: RoutineRunSettingsProps) {
    const { t } = useTranslation('routines');
    const [open, setOpen] = useState(false);
    const rule = useRoutineAccountRule(endpointId, projectId);
    const choice = usePlannedAccountChoice(provider, account, rule);
    const trouble = useAccountTrouble(provider, account, rule);
    const onlyColorId = useAccountColorId(provider, account);
    // With one account there is no choice and a run surely takes it, so its color shows as in the composer.
    const colorId = choice === null ? onlyColorId : choice.current?.account.color;
    const model = providers.find((entry) => entry.kind === provider)?.models.find((entry) => entry.slug === selection.model);

    const chooseModel = (next: AgentKind, slug: string): void => {
        const picked: ModelSelection = { model: slug, options: {} };

        // An account belongs to one CLI, so another CLI starts on its default one.
        onChange(next === provider ? { selection: picked } : { provider: next, selection: picked, account: null });
    };

    return (
        // The pill has no ground of its own at rest, so its mark lines up with the prompt above it. The margin is on the
        // whole column: on the pill alone it made the column too narrow for the pill, which cut the model's name.
        <div className="-ml-2.5 flex min-w-0 flex-col items-start gap-1">
            <div className={clsx('flex max-w-full', disabled && 'opacity-60')}>
                <RunSettings
                    disabled={disabled}
                    providers={providers}
                    provider={provider}
                    selection={selection}
                    model={model}
                    runtimeMode={mode}
                    open={open}
                    onOpenChange={setOpen}
                    onModel={chooseModel}
                    onOption={(id, value) => onChange({ selection: { ...selection, options: { ...selection.options, [id]: value } } })}
                    onMode={(next) => onChange({ mode: next })}
                    account={
                        choice === null
                            ? null
                            : { choice, started: false, onPick: (id) => onChange({ account: id }), onDefault: () => onChange({ account: null }) }
                    }
                    {...(colorId === undefined ? {} : { accountColorId: colorId })}
                    kbd={null}
                    side="bottom"
                />
            </div>
            {trouble !== null && (
                <p role="status" className="pl-2.5 text-xs text-status-needs-you">
                    {t(`accountTrouble.${trouble}`)}
                </p>
            )}
        </div>
    );
}
