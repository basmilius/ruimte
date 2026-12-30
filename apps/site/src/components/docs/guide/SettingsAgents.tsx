'use client';

import { Segmented, Switch } from '@adecore/ui';
import { SettingsRow, SettingsSection } from '@adecore/ui/settings';
import { AgentsSettingsFrame } from './SettingsFrame.tsx';

/* The words of `settings.agents.*` in the client. */
const ROWS = [
    {
        label: 'Agents can use browsers',
        description: 'Agents can open pages in an empty Chrome of their own, which you watch in the chat. Turning this off closes the ones that are open.',
        on: true
    },
    { label: 'Agents may delete any view or node', description: 'When off, an agent deletes only views and nodes it made.', on: false },
    {
        label: 'Agents may reach all open projects',
        description:
            'Agents can read your other open projects, start agents there and open recent projects. They can also search every chat in their own project. Closing or creating a project always needs your OK.',
        on: false
    },
    {
        label: 'Continue after a usage limit',
        description: 'Chats that hit a usage limit continue once it resets. A turn that failed on an overloaded model tries again later.',
        on: true
    }
] as const;

/* The settings dialog of `@adecore/ui/settings` on the Agents section, with ADE CORE's own rows and switches. */
export function SettingsAgents() {
    return (
        <AgentsSettingsFrame label="The Settings dialog on Agents. The navigation lists General and Keyboard, then Workspace and AI sections. The pane has the tabs Agents, Chats, Terminal, Computer use and MCP. The Agents tab shows Short texts, with a Text model choice between Automatic and Choose, and What agents may do, with four switches.">
            <SettingsSection title="Short texts">
                <SettingsRow
                    label="Text model"
                    description="Writes chat titles, commit messages and conflict proposals on this machine. The editor has its own model."
                    control={
                        <Segmented
                            value="automatic"
                            options={[
                                { id: 'automatic', label: 'Automatic' },
                                { id: 'custom', label: 'Choose' }
                            ]}
                            label="Text model"
                            onValueChange={() => undefined}
                        />
                    }
                />
            </SettingsSection>
            <SettingsSection title="What agents may do" description="Applies to this machine, on every device you use it from.">
                {ROWS.map((row) => (
                    <SettingsRow
                        key={row.label}
                        label={row.label}
                        description={row.description}
                        control={<Switch checked={row.on} onCheckedChange={() => undefined} label={row.label} />}
                    />
                ))}
            </SettingsSection>
        </AgentsSettingsFrame>
    );
}
