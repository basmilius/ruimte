import { usageHandlers } from '@adecore/agents/host';
import type { UsageMonitor, UsageService } from '@adecore/agents/usage';
import type { AgentUsageResult } from '@ruimte/contracts';
import type { Area } from '../area.ts';
import { registerAgentHandlers } from './agent.ts';

interface UsageDeps {
    usage: UsageService;
    limits: UsageMonitor;
    agentUsage(nodeId: string): Promise<AgentUsageResult>;
}

export function usageArea({ usage, limits, agentUsage }: UsageDeps): Area {
    // Started before anything is awaited, awaited once the rest has stopped: the numbers are on disk by then.
    let limitsKept: Promise<void> = Promise.resolve();

    return {
        name: 'usage',
        sources: [usage, limits],
        handlers: (dispatcher) => {
            registerAgentHandlers(dispatcher, usageHandlers(usage, limits));
            dispatcher.register('agent.usage', ({ nodeId }) => agentUsage(nodeId));
        },
        stop: [
            { phase: 'halt', label: 'Stopping usage', run: () => usage.stop() },
            {
                phase: 'halt',
                label: 'Stopping limits',
                run: () => {
                    limitsKept = limits.stop();
                }
            },
            { phase: 'last', label: 'Writing the plan limits', run: () => limitsKept }
        ]
    };
}
