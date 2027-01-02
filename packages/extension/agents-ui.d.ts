/**
 * The pieces of a chat as Ruimte draws them: markdown, messages, tool rows, diffs. They draw what you hand them and talk to no
 * agent; a chat that does is `Chat` in `@ruimte/extension/client`. On the ADE CORE version this Ruimte ships, with no promise between releases,
 * so it is a proposed part: name `agentsUi` under `proposed` in the manifest to import it.
 */
export * from '@adecore/agents-react/chat/ui';
