import { Switch } from '@adecore/ui';
import { SettingsRow } from '@adecore/ui/settings';
import { useTranslation } from 'react-i18next';
import { useMachineSetting } from '@/machine-ui/machine-setting';
import type { MachineSwitch } from '@/machine-ui/machine-switches';
import { useMachineWait } from '@/machines/machine-wait';
import { usePickedMachine } from '@/machines/picked-machine';
import { SettingsSection } from '@/machines/SettingsSection';
import type { Endpoint } from '@/state/endpoints';
import { useServers } from '@/state/server';

// The i18n group under `agents` each switch reads its words from.
const WORDS: Record<MachineSwitch, string> = {
    agentsDeleteAnyView: 'deleteAnyView',
    agentsUseBrowsers: 'useBrowsers',
    reachOpenProjects: 'reachOpenProjects',
    resumeAtReset: 'resumeAtReset',
    visualReplies: 'visualReplies',
    promptSuggestions: 'promptSuggestions'
};

function MachineSwitchRow({ endpoint, setting }: { endpoint: Endpoint; setting: MachineSwitch }) {
    const { t } = useTranslation('settings');
    const info = useServers((s) => s.byEndpoint[endpoint.id]);
    const wait = useMachineWait(endpoint.id);
    const { busy, save } = useMachineSetting(endpoint);
    const words = `agents.${WORDS[setting]}`;

    // A machine from before the switch has nothing to turn on or off.
    if (wait === null && info !== undefined && info[setting] === undefined) {
        return null;
    }

    return (
        <SettingsRow
            searchId={words}
            label={t(`${words}.label`)}
            description={wait ?? t(`${words}.description`)}
            control={
                <Switch
                    checked={info?.[setting] === true}
                    onCheckedChange={(checked) => void save({ [setting]: checked })}
                    // The section names the machine, a screen reader reading the switch alone does not.
                    label={t(`${words}.rowLabel`, { machine: endpoint.label })}
                    disabled={busy || wait !== null}
                />
            }
        />
    );
}

/*
 * What agents may do on the machine picked in the section's tag, under the settings about agents and
 * chats rather than in the Account pane. That pane is about reaching a machine and whether it answers;
 * this is about an agent.
 */
export function MachineSwitchSection({ title, settings }: { title: string; settings: readonly MachineSwitch[] }) {
    const { t } = useTranslation('settings');
    const endpoint = usePickedMachine();

    if (endpoint === null) {
        return null;
    }

    return (
        <SettingsSection title={title} description={t('agents.machine.description')} scope="machine" machine="picked">
            {settings.map((setting) => (
                <MachineSwitchRow key={`${endpoint.id}:${setting}`} endpoint={endpoint} setting={setting} />
            ))}
        </SettingsSection>
    );
}
