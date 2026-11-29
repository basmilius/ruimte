import { Input, Select, Switch } from '@adecore/ui';
import { SettingsRow, SettingsTabs } from '@adecore/ui/settings';
import { createElement, useState, useSyncExternalStore } from 'react';
import { useTranslation } from 'react-i18next';
import { settingKey, subscribeStorage, writeExtensionStorage } from '@/extensions/host/extension-storage';
import { useInstalledExtensions } from '@/extensions/loader';
import { SettingsSection } from '@/machines/SettingsSection';
import { useContributions, type ExtensionSettingsTab, type SettingField, type SettingGroup } from '@/state/extension-registry';
import { storedText } from '@/state/stored-json';
import { useToasts } from '@/state/toasts';

function Field({ id, field }: { id: string; field: SettingField }) {
    const { t } = useTranslation('shell');
    const name = useInstalledExtensions((state) => state.installed.find((entry) => entry.manifest.id === id)?.manifest.name ?? id);
    const key = settingKey(id, field.key);
    const stored = useSyncExternalStore(subscribeStorage, () => storedText(key).read());
    const value = stored === null ? field.default : (JSON.parse(stored) as boolean | string);
    // The row reads back what is kept, so a refused write leaves the old value in view; this says why.
    const write = (next: boolean | string): void => {
        if (!writeExtensionStorage(key, next)) {
            useToasts.getState().show({ kind: 'error', title: t('extensions.storageFailed', { name }), description: field.label });
        }
    };

    return <SettingFieldRow field={field} value={value} onChange={write} />;
}

interface SettingFieldRowProps {
    field: SettingField;
    value: boolean | string;
    onChange(next: boolean | string): void;
    searchId?: string;
}

/* One field an extension named, as the row of a setting, wherever its value is kept. */
export function SettingFieldRow({ field, value, onChange, searchId }: SettingFieldRowProps) {
    return (
        <SettingsRow
            label={field.label}
            {...(searchId === undefined ? {} : { searchId })}
            {...(field.description === undefined ? {} : { description: field.description })}
            control={
                field.type === 'boolean' ? (
                    <Switch checked={value === true} label={field.label} onCheckedChange={onChange} />
                ) : field.type === 'select' ? (
                    <Select value={String(value)} label={field.label} align="end" items={[...(field.options ?? [])]} onValueChange={onChange} />
                ) : (
                    <Input aria-label={field.label} value={String(value)} onChange={(event) => onChange(event.target.value)} />
                )
            }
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
            {group.fields.map((field) => (
                <Field key={field.key} id={id} field={field} />
            ))}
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
