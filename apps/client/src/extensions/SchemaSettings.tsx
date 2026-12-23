import { Input, Select, Switch } from '@adecore/ui';
import { SettingsRow, SettingsTabs } from '@adecore/ui/settings';
import { isTimeOfDay, machineSettingKey } from '@ruimte/contracts';
import { createElement, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { settingKey, useExtensionStorage, writeExtensionStorage } from '@/extensions/host/extension-storage';
import { useMachineStorage } from '@/extensions/host/machine-storage';
import { useServerMachine } from '@/extensions/host/server-link';
import { useInstalledExtensions } from '@/extensions/loader';
import { SettingsSection } from '@/machines/SettingsSection';
import { useContributions, type ExtensionSettingsTab, type SettingField, type SettingGroup, type SettingValue } from '@/state/extension-registry';
import { useToasts } from '@/state/toasts';

/* The row reads back what is kept, so a refused write leaves the old value in view; this says why. */
function useKeepFailed(id: string): (text: string) => void {
    const { t } = useTranslation('shell');
    const name = useInstalledExtensions((state) => state.installed.find((entry) => entry.manifest.id === id)?.manifest.name ?? id);

    return (description) => useToasts.getState().show({ kind: 'error', title: t('extensions.storageFailed', { name }), description });
}

interface FieldProps {
    id: string;
    field: SettingField;
}

function ComputerField({ id, field }: FieldProps) {
    const failed = useKeepFailed(id);
    const key = settingKey(id, field.key);
    const value = useExtensionStorage<SettingValue>(key, field.default);

    return (
        <SettingFieldRow
            field={field}
            value={value}
            onChange={(next) => {
                if (!writeExtensionStorage(key, next)) {
                    failed(field.label);
                }
            }}
        />
    );
}

/* Kept on the machine that runs `server/`, whose `settings` reads it. */
function MachineField({ id, field }: FieldProps) {
    const failed = useKeepFailed(id);
    const { transport, endpointId } = useServerMachine(id);
    const [value, write] = useMachineStorage<SettingValue>(transport, endpointId, id, machineSettingKey(field.key), field.default, failed);

    return <SettingFieldRow field={field} value={value} onChange={write} />;
}

interface SettingFieldRowProps {
    field: SettingField;
    value: SettingValue;
    onChange(next: SettingValue): void;
    searchId?: string;
}

/* A number is kept as text until a person leaves the field, since half of one is often no number the field takes. */
function NumberControl({ field, value, onChange }: Pick<SettingFieldRowProps, 'field' | 'value' | 'onChange'>) {
    const { min = Number.NEGATIVE_INFINITY, max = Number.POSITIVE_INFINITY } = field;
    const [draft, setDraft] = useState<string | null>(null);
    const commit = (): void => {
        const next = Number(draft);

        setDraft(null);

        if (draft !== null && draft.trim() !== '' && Number.isFinite(next) && next >= min && next <= max && next !== value) {
            onChange(next);
        }
    };

    return (
        <Input
            type="number"
            size="sm"
            className="w-28"
            aria-label={field.label}
            min={field.min}
            max={field.max}
            step={field.step ?? 'any'}
            value={draft ?? String(value)}
            onChange={(event) => setDraft(event.target.value)}
            onBlur={commit}
            onKeyDown={(event) => {
                if (event.key === 'Enter') {
                    commit();
                }
            }}
        />
    );
}

function FieldControl({ field, value, onChange }: Pick<SettingFieldRowProps, 'field' | 'value' | 'onChange'>) {
    switch (field.type) {
        case 'boolean':
            return <Switch checked={value === true} label={field.label} onCheckedChange={onChange} />;
        case 'select':
            return <Select value={String(value)} label={field.label} align="end" items={[...(field.options ?? [])]} onValueChange={onChange} />;
        case 'number':
            return <NumberControl field={field} value={value} onChange={onChange} />;
        case 'time':
            return (
                <Input
                    type="time"
                    size="sm"
                    className="w-28"
                    aria-label={field.label}
                    value={String(value)}
                    onChange={(event) => {
                        // Empty while a person clears a part of it, which is no time to keep.
                        if (isTimeOfDay(event.target.value)) {
                            onChange(event.target.value);
                        }
                    }}
                />
            );
        case 'text':
            return <Input aria-label={field.label} value={String(value)} onChange={(event) => onChange(event.target.value)} />;
    }
}

/* One field an extension named, as the row of a setting, wherever its value is kept. */
export function SettingFieldRow({ field, value, onChange, searchId }: SettingFieldRowProps) {
    return (
        <SettingsRow
            label={field.label}
            {...(searchId === undefined ? {} : { searchId })}
            {...(field.description === undefined ? {} : { description: field.description })}
            control={<FieldControl field={field} value={value} onChange={onChange} />}
        />
    );
}

function Groups({ id, groups }: { id: string; groups: readonly SettingGroup[] }) {
    return groups.map((group, index) => (
        <SettingsSection
            key={group.title ?? index}
            {...(group.title === undefined ? {} : { title: group.title })}
            {...(group.description === undefined ? {} : { description: group.description })}
        >
            {group.fields.map((field) =>
                field.scope === 'machine' ? <MachineField key={field.key} id={id} field={field} /> : <ComputerField key={field.key} id={id} field={field} />
            )}
        </SettingsSection>
    ));
}

/* The tabs of an extension's page, as Ruimte's own settings pages have them; the first is in front when the page opens. */
function Tabs({ id, tabs }: { id: string; tabs: readonly ExtensionSettingsTab[] }) {
    const { t } = useTranslation('settings');
    const [picked, setPicked] = useState<string | null>(null);
    const tab = tabs.find((each) => each.id === picked) ?? tabs[0];

    if (tab === undefined) {
        return null;
    }

    return (
        <>
            <SettingsTabs
                value={tab.id}
                tabs={tabs.map((each) => ({ id: each.id, label: each.label }))}
                label={t('extensions.tabs')}
                onValueChange={setPicked}
            />
            {tab.component === null ? <Groups id={id} groups={tab.groups} /> : createElement(tab.component)}
        </>
    );
}

/*
 * Fields an extension named, in rows like any other setting, in sections when it groups them and in tabs when it has
 * more than one page of them, so a simple one needs no React.
 */
export function SchemaSettings({ id }: { id: string }) {
    const schema = useContributions((state) => state.extensionSchemas.find((each) => each.id === id));

    if (schema === undefined) {
        return null;
    }

    return schema.tabs.length > 0 ? <Tabs id={id} tabs={schema.tabs} /> : <Groups id={id} groups={schema.groups} />;
}
