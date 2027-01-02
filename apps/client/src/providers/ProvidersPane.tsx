import { ProvidersPane as Pane } from '@adecore/agents-react/providers';
import { useProvidersStore } from '@adecore/agents-react/state';
import { isExtensionAgentKind, type AgentKind, type ProviderInfo } from '@ruimte/contracts';
import { useTranslation } from 'react-i18next';
import { AcpServerSection, AcpServerStepBody, AgyUpdateSection } from '@/providers/AcpServerSection';
import { ClaudeApiSection, NanoGptSection } from '@/providers/ApiKeySection';
import { ClaudeMemorySection } from '@/providers/ClaudeMemorySection';
import { CliVersionSection } from '@/providers/CliVersionSection';
import { RegistryCatalogPage } from '@/providers/RegistryCatalogPage';
import { agyTooOld, useAcpServer } from '@/providers/use-acp-server';
import { useCliVersions, useRegistryCatalog } from '@/providers/use-provider-installs';
import { useEndpointId } from '@/state/current-endpoint';
import { useUi } from '@/state/ui';
import { useMachineAnswers } from '@/transport/features';
import { useDetectProviders } from '@/transport/provider-detection';

/* The registry is read only once a person opens the page to add a provider. */
function RegistryCatalog({ endpointId, onOpen }: { endpointId: string; onOpen(kind: AgentKind): void }) {
    const registry = useRegistryCatalog(endpointId);
    return <RegistryCatalogPage registry={registry} onOpen={onOpen} />;
}

/* `target` is for a pane outside the settings, which otherwise follows the row the settings were opened at. */
export function ProvidersPane({ target: ownTarget }: { target?: string }) {
    const { t } = useTranslation('settings');
    const endpointId = useEndpointId();
    const settingsTarget = useUi((s) => s.settings.target);
    const target = ownTarget ?? settingsTarget;
    const antigravity = useAcpServer(endpointId, 'antigravity');
    const registryAnswers = useMachineAnswers(endpointId, 'provider.registry');
    const versions = useCliVersions(endpointId);
    const providers = useProvidersStore((s) => s.byScope[endpointId]?.providers);
    const claudeInstalled = providers?.find((provider) => provider.kind === 'claude')?.installed !== false;
    useDetectProviders();
    // Only a machine of an older Ruimte runs Antigravity on a server of its own; this one answers `unsupported`.
    const offeredServer = antigravity.server !== null && antigravity.server.state !== 'unsupported' ? antigravity.server : null;
    const detailOf = (provider: ProviderInfo) => {
        if (provider.kind === 'anthropic-claude-api') {
            return <ClaudeApiSection key={endpointId} endpointId={endpointId} />;
        }
        if (provider.kind === 'nanogpt') {
            return <NanoGptSection key={endpointId} endpointId={endpointId} />;
        }
        if (provider.kind !== 'antigravity') {
            return null;
        }
        if (agyTooOld(provider, antigravity.server)) {
            return <AgyUpdateSection />;
        }
        return offeredServer ? <AcpServerSection provider={provider} acp={antigravity} server={offeredServer} /> : null;
    };
    // A machine of an older Ruimte installs the server as the step after the CLI; none while it has not said where it stands.
    const installStepOf = (provider: ProviderInfo) =>
        provider.kind !== 'antigravity' || offeredServer === null
            ? null
            : {
                  title: t('providers.acpServer.step'),
                  done: offeredServer.state === 'installed',
                  body: <AcpServerStepBody acp={antigravity} server={offeredServer} />
              };
    const setupStatusOf = (provider: ProviderInfo) => {
        // The machine reports a provider behind a key installed once a saved key brought it models.
        // It also needs Claude Code, which it runs in.
        if (provider.kind === 'anthropic-claude-api' && !provider.installed) {
            return { text: t(claudeInstalled ? 'providers.claudeApi.noKey' : 'providers.claudeApi.noCli'), tone: 'warning' as const };
        }
        if (provider.kind === 'nanogpt' && !provider.installed) {
            return { text: t('providers.nanogpt.noKey'), tone: 'warning' as const };
        }
        if (agyTooOld(provider, antigravity.server)) {
            return { text: t('providers.agy.note'), tone: 'warning' as const };
        }
        // An extension's agent runs in no terminal, which the list reads as a provider with nothing to install.
        if (isExtensionAgentKind(provider.kind) && !provider.installed) {
            return { text: t('providers.extensionAgent.notInstalled'), tone: 'muted' as const };
        }
        return null;
    };
    const sectionsOf = (provider: ProviderInfo) => {
        const version = versions.versionOf(provider.kind);

        return (
            <>
                {provider.kind === 'claude' && <ClaudeMemorySection endpointId={endpointId} />}
                {version !== null && <CliVersionSection provider={provider} versions={versions} version={version} />}
            </>
        );
    };
    return (
        <Pane
            target={target}
            detailOf={detailOf}
            installStepOf={installStepOf}
            setupStatusOf={setupStatusOf}
            sectionsOf={sectionsOf}
            {...(registryAnswers ? { addPage: (added: (kind: AgentKind) => void) => <RegistryCatalog endpointId={endpointId} onOpen={added} /> } : {})}
        />
    );
}
