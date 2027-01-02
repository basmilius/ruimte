import { runtimeModeLabel, useChatPreferences, useNewAccountChoice } from '@adecore/agents-react/chat';
import { AccountDot, AgentIcon } from '@adecore/agents-react/providers';
import { useProviders } from '@adecore/agents-react/state';
import { AccountMenuItem } from '@adecore/agents-react/usage';
import { Icon, IconButton, Menu } from '@adecore/ui';
import { separatesGroups, type AgentKind, type ProviderInfo } from '@ruimte/contracts';
import { Bot, MessageSquare, type LucideIcon } from 'lucide-react';
import { useId, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { agentTargetLabel } from '@/agents/nodes';
import type { AgentTarget } from '@/state/agent-availability';
import { useDocument } from '@/state/document';
import { useUi } from '@/state/ui';
import { useDetectProviders } from '@/transport/provider-detection';
import { availableAgents } from '../state/agent-availability';

// A long account name is cut off, which leaves room for the row's tooltip beside the menu, and never squeezes the icon in front of it.
const POPUP_CLASS = 'max-w-96 min-w-64 [&_svg]:shrink-0';

function Submenu({ label, icon, children }: { label: string; icon: ReactNode; children: ReactNode }) {
    return (
        <Menu.SubmenuRoot>
            <Menu.SubmenuTrigger>
                {icon} {label}
            </Menu.SubmenuTrigger>
            <Menu.Popup className={POPUP_CLASS}>{children}</Menu.Popup>
        </Menu.SubmenuRoot>
    );
}

type PickAgent = (target: AgentTarget, provider: ProviderInfo, account?: string) => void;

/* What the CLIs before one drew, which decides whether a separator sets it apart from them. */
type Drawn = 'nothing' | 'row' | 'group';

interface ChainProps {
    target: AgentTarget;
    provider: ProviderInfo;
    rest: ProviderInfo[];
    /* Stands above the first row, and is left out with it. */
    heading: ReactNode;
    /* The id of what describes every row, since the arrow keys skip the heading. */
    describedBy: string | undefined;
    onPick: PickAgent;
    drawn: Drawn;
    previous: AgentKind | undefined;
    waiting: boolean;
}

/*
 * The rows of one CLI, then those of the CLIs after it. Each CLI's account choice is a hook, and the
 * separators and the empty state depend on the choices of the others, so each CLI hands what it drew
 * on to the next.
 *
 * A CLI with several accounts is a group under its own name, so a person starts on the account they
 * mean, the project's default tagged. A known account always goes along, also the CLI's own: absent
 * would leave it to the project and the order of the accounts.
 */
function ProviderChain({ target, provider, rest, heading, describedBy, onPick, drawn, previous, waiting }: ChainProps) {
    const { t } = useTranslation('agents');
    const rule = useDocument((s) => s.accounts);
    const choice = useNewAccountChoice(provider.kind, rule);
    let own: ReactNode = null;
    let mine: Drawn = 'nothing';
    if (choice.status === 'unsupported') {
        // A machine without accounts for this CLI starts it under the CLI's own login.
        mine = 'row';
        own = (
            <AccountMenuItem
                kind={provider.kind}
                mark={<AgentIcon kind={provider.kind} decorative />}
                name={provider.name}
                aria-describedby={describedBy}
                onClick={() => onPick(target, provider)}
            />
        );
    } else if (choice.status === 'ready' && choice.offered.length === 1) {
        const entry = choice.offered[0]!;
        mine = 'row';
        own = (
            <AccountMenuItem
                kind={provider.kind}
                account={entry.id}
                mark={<AgentIcon kind={provider.kind} decorative />}
                name={entry.isDefault ? provider.name : t('menu.onAccount', { provider: provider.name, account: choice.nameOf(entry) })}
                aria-describedby={describedBy}
                onClick={() => onPick(target, provider, entry.id)}
            />
        );
    } else if (choice.status === 'ready' && choice.offered.length > 1) {
        mine = 'group';
        own = (
            <Menu.Group>
                <Menu.GroupLabel className="flex items-center gap-2">
                    <AgentIcon kind={provider.kind} decorative />
                    {provider.name}
                </Menu.GroupLabel>
                {choice.offered.map((entry) => (
                    <AccountMenuItem
                        key={entry.id}
                        kind={provider.kind}
                        account={entry.id}
                        mark={
                            // As wide as an agent's icon, so the names line up with the rows that have one.
                            <span className="grid w-3.5 shrink-0 place-items-center">
                                <AccountDot color={entry.account.color} />
                            </span>
                        }
                        name={choice.nameOf(entry)}
                        aria-describedby={describedBy}
                        onClick={() => onPick(target, provider, entry.id)}
                    >
                        {entry.id === choice.projectDefault && <span className="shrink-0 text-xs text-text-faint">{t('menu.projectDefault')}</span>}
                    </AccountMenuItem>
                ))}
            </Menu.Group>
        );
    }
    // While the accounts load nothing is offered: a start without one could land on an account that is off.
    const nextWaiting = waiting || choice.status === 'loading';
    const nextDrawn = mine === 'nothing' ? drawn : mine;
    const nextPrevious = mine === 'nothing' ? previous : provider.kind;
    const [next, ...after] = rest;
    const separated = mine === 'group' || drawn === 'group' || separatesGroups(previous, provider.kind);
    return (
        <>
            {mine !== 'nothing' && drawn === 'nothing' && heading}
            {mine !== 'nothing' && drawn !== 'nothing' && separated && <Menu.Separator />}
            {own}
            {next === undefined ? (
                nextDrawn === 'nothing' && <NoAgentRow connecting={nextWaiting} />
            ) : (
                <ProviderChain
                    key={next.kind}
                    target={target}
                    provider={next}
                    rest={after}
                    heading={heading}
                    describedBy={describedBy}
                    onPick={onPick}
                    drawn={nextDrawn}
                    previous={nextPrevious}
                    waiting={nextWaiting}
                />
            )}
        </>
    );
}

/* What the submenu says when it has no agent to start: it is still connecting, or there is none to set up yet. */
function NoAgentRow({ connecting }: { connecting: boolean }) {
    const { t } = useTranslation('agents');
    if (connecting) {
        return <Menu.Item disabled>{t('menu.connecting')}</Menu.Item>;
    }
    return (
        <Menu.Item onClick={() => useUi.getState().setSettings({ open: true, section: 'agents' })}>
            <Icon icon={Bot} size={14} />
            {t('menu.setup')}
        </Menu.Item>
    );
}

/*
 * The agent rows of one submenu, straight from the daemon's catalog so the dock, the canvas menu
 * and the palette never drift apart. A CLI the daemon did not find, or whose accounts are all turned
 * off, is left out: the Agents settings pane answers where it went, not a disabled row here.
 */
function AgentRows({ target, onPick }: { target: AgentTarget; onPick: PickAgent }) {
    const { t } = useTranslation('agents');
    const providers = useProviders((s) => s.providers);
    const loaded = useProviders((s) => s.loaded);
    const runtimeMode = useChatPreferences((s) => s.terminalRuntimeMode);
    const modeId = useId();
    const rows = availableAgents(providers, target);
    useDetectProviders();

    const [first, ...rest] = rows;
    if (first === undefined) {
        return <NoAgentRow connecting={!loaded} />;
    }
    // Every terminal starts in the same mode, so it stands once above the rows and leaves their end to the account's use.
    const heading = target === 'terminal' && (
        <>
            <Menu.Label id={modeId} className="flex items-center">
                {t('menu.permissions')} <Menu.Hint>{runtimeModeLabel(runtimeMode)}</Menu.Hint>
            </Menu.Label>
            <Menu.Separator />
        </>
    );
    return (
        <ProviderChain
            key={first.kind}
            target={target}
            provider={first}
            rest={rest}
            heading={heading}
            describedBy={target === 'terminal' ? modeId : undefined}
            onPick={onPick}
            drawn="nothing"
            previous={undefined}
            waiting={false}
        />
    );
}

/* The chat rows behind a button of their own, for a bar that offers only a new chat. */
export function ChatAgentMenu({
    label,
    icon,
    tabIndex,
    onPick
}: {
    label: string;
    icon: LucideIcon;
    tabIndex?: number;
    onPick(provider: ProviderInfo, account?: string): void;
}) {
    return (
        <Menu.Root>
            <IconButton render={<Menu.Trigger />} icon={icon} size="sm" label={label} tabIndex={tabIndex} />
            <Menu.Popup align="end" className={POPUP_CLASS}>
                <AgentRows target="chat" onPick={(_target, provider, account) => onPick(provider, account)} />
            </Menu.Popup>
        </Menu.Root>
    );
}

/*
 * One target on its own, for a menu that puts its rows in an order of its own. `label` and `icon` name
 * what the picked agent goes into when that is more than its chat or terminal, such as a design.
 */
export function AgentSubmenu({ target, onPick, label, icon }: { target: AgentTarget; onPick: PickAgent; label?: string; icon?: LucideIcon }) {
    return (
        <Submenu label={label ?? agentTargetLabel(target)} icon={<Icon icon={icon ?? (target === 'chat' ? MessageSquare : Bot)} size={14} />}>
            <AgentRows target={target} onPick={onPick} />
        </Submenu>
    );
}

export function AgentSubmenus({ onPick }: { onPick: PickAgent }) {
    return (
        <>
            <AgentSubmenu target="chat" onPick={onPick} />
            <AgentSubmenu target="terminal" onPick={onPick} />
        </>
    );
}
