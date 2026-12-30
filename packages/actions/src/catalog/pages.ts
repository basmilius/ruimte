import { BrowserRunControlPayloadSchema } from '@ruimte/contracts';
import { z } from 'zod';
import { BROWSER_RUN_MAX_STEPS, BrowserStepSchema } from './browser-steps.ts';
import {
    AGENT,
    PERSON,
    PERSON_VOICE_AND_AGENT,
    operatedView,
    browserNode,
    browserOutcome,
    PERSON_VOICE_AGENT_AND_EXTENSION,
    PERSON_AGENT_AND_EXTENSION,
    givenMachine
} from './fields.ts';

export const PAGES_ACTIONS = {
    'browser.inspect': {
        title: 'Read a page',
        description: 'Where the page of a browser node stands: its address, its title, whether it is loading and what its history holds.',
        effect: 'read',
        domain: 'pages',
        actors: PERSON_VOICE_AGENT_AND_EXTENSION,
        input: z.object({ nodeId: browserNode, viewId: operatedView }),
        output: browserOutcome
    },
    'browser.navigate': {
        title: 'Go to an address',
        description: 'Sends the page of a browser node to an address.',
        effect: 'external',
        domain: 'pages',
        actors: PERSON_VOICE_AGENT_AND_EXTENSION,
        input: z.object({ nodeId: browserNode, viewId: operatedView, url: z.string().min(1).describe('A whole http or https address, scheme and all') }),
        output: browserOutcome.extend({
            // The address a node that had none was given: written in the project, with no page driven.
            assigned: z.object({ url: z.string(), title: z.string() }).nullable()
        })
    },
    'browser.back': {
        title: 'Go back',
        description: 'Takes the page one step back through its own history.',
        effect: 'external',
        domain: 'pages',
        actors: PERSON_VOICE_AGENT_AND_EXTENSION,
        input: z.object({ nodeId: browserNode, viewId: operatedView }),
        output: browserOutcome
    },
    'browser.forward': {
        title: 'Go forward',
        description: 'Takes the page one step forward again, after a step back.',
        effect: 'external',
        domain: 'pages',
        actors: PERSON_VOICE_AGENT_AND_EXTENSION,
        input: z.object({ nodeId: browserNode, viewId: operatedView }),
        output: browserOutcome
    },
    'browser.reload': {
        title: 'Reload a page',
        description: 'Loads the page of a browser node again.',
        effect: 'external',
        domain: 'pages',
        actors: PERSON_VOICE_AGENT_AND_EXTENSION,
        input: z.object({
            nodeId: browserNode,
            viewId: operatedView,
            hard: z.boolean().describe('Loads it past the cache, the way a person holding shift would')
        }),
        output: browserOutcome
    },
    'browser.stop': {
        title: 'Stop loading',
        description: 'Ends a load that is still running, leaving the page as far as it got.',
        effect: 'external',
        domain: 'pages',
        actors: PERSON_VOICE_AND_AGENT,
        input: z.object({ nodeId: browserNode, viewId: operatedView }),
        output: browserOutcome
    },
    'browser.screenshot': {
        title: 'Photograph a page',
        description: 'Writes a png of the page of a browser node and answers where it is.',
        effect: 'read',
        domain: 'pages',
        actors: PERSON_AGENT_AND_EXTENSION,
        input: z.object({ nodeId: browserNode, viewId: operatedView }),
        output: browserOutcome.extend({
            // On this machine, outside the project folder; null when nobody has the page open.
            path: z.string().nullable()
        })
    },
    'browser.run': {
        title: 'Run steps in headless browsers',
        description: 'Runs a list of steps in headless browser pages of the agent itself, which start empty and end with their session.',
        effect: 'external',
        domain: 'pages',
        actors: AGENT,
        input: z.strictObject({
            url: z.string().min(1).nullish().describe('Where the pages go first; without a session it starts one'),
            session: z.string().min(1).nullish(),
            browsers: z.array(z.string().min(1)).min(1).nullish(),
            steps: z.array(BrowserStepSchema).max(BROWSER_RUN_MAX_STEPS)
        }),
        output: z.object({
            session: z.string(),
            // The session is over: its last step closed it, a person stopped it or its browser went.
            ended: z.boolean(),
            address: z.string().nullable(),
            pages: z.array(
                z.object({
                    id: z.string(),
                    state: z.enum(['done', 'waiting', 'failed', 'missing', 'unsupported']),
                    // How many steps are done, or for a page that is not the step it is at; 0 while its address loads.
                    at: z.number().int(),
                    total: z.number().int(),
                    // Why it failed or what it waits for; null when it is done.
                    code: z.string().nullable(),
                    // The title of a page that is done, else the code in words.
                    note: z.string()
                })
            ),
            // What a step answered with or something the page did by itself, in the order it happened.
            results: z.array(z.object({ page: z.string(), step: z.number().int(), kind: z.string(), text: z.string() })),
            // One outline per `look`: whole for the pages that agree, and only what differs for the rest.
            looks: z.array(z.object({ step: z.number().int(), pages: z.array(z.string()), differsFrom: z.string().nullable(), lines: z.array(z.string()) })),
            // `asked` for a `shot` step, false for the picture of a page that failed.
            shots: z.array(z.object({ page: z.string(), path: z.string(), asked: z.boolean() }))
        })
    },
    'browserRun.control': {
        title: "Pause, resume or stop an agent's browsers",
        description: 'Pauses the headless browsers of an agent before their next step, lets them go on, or ends them.',
        effect: 'external',
        domain: 'pages',
        // The person's own hand on the card; an agent ends its session with a step.
        actors: PERSON,
        input: BrowserRunControlPayloadSchema.extend({ endpointId: givenMachine }),
        output: BrowserRunControlPayloadSchema.extend({ endpointId: z.string() })
    }
} as const;
