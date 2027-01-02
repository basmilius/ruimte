import { createCipheriv, createHash, createPrivateKey, createPublicKey, diffieHellman, hkdfSync, sign } from 'node:crypto';
import { resolve } from 'node:path';
import * as chat from '@adecore/agent-contracts/chat';
import * as envelope from '@adecore/agent-contracts/envelope';
import { appendToolOutput, TOOL_OUTPUT_TAIL } from '@adecore/agent-contracts/text';
import { wireStampOf } from '@adecore/agent-contracts/tolerance';
import { PLAN_STATE_MARKERS } from '@adecore/plan';
import * as plan from '@adecore/plan/protocol';
import { z } from 'zod';
import { writeGenerated } from '../../../apps/ios/Scripts/generated.ts';
import * as address from '../../pulsar/src/address-book.ts';
import * as broker from '../../pulsar/src/broker.ts';
import * as push from '../../pulsar/src/push.ts';
import * as signaling from '../../pulsar/src/signaling.ts';
import * as signing from '../../pulsar/src/signing.ts';
import * as agent from '../src/agent.ts';
import { LEAN_CHATS_FEATURE } from '../src/auth.ts';
import { BYTES_CHUNK_MAX, BYTES_READ_MAX_BYTES, BYTES_REPLY_KIND, BYTES_REPLY_MAX_BYTES, CHAT_MODEL_MAX_BYTES } from '../src/bytes.ts';
import * as liveness from '../src/direct-liveness.ts';
import * as direct from '../src/direct.ts';
import { REQUEST_SCHEMAS, EVENT_SCHEMAS } from '../src/index.ts';
import { LIVE_FRAME_KIND, LIVE_FRAME_MAX_BYTES } from '../src/live-frame.ts';
import { NODE_ACCENT_COLORS, NODE_ACCENT_NAMES } from '../src/node-accents.ts';
import { CameraSchema, CanvasNodeSchema, NodeKindSchema, PROJECT_VIEW_KINDS, ProjectViewSchema } from '../src/project.ts';
import { PROTOCOL_VERSION } from '../src/protocol.ts';
import * as server from '../src/server.ts';
import * as task from '../src/task.ts';
import { KNOWN_AGENT_KINDS } from '../src/tolerance.ts';
import { refinementsOf, UNNAMED_REFINEMENTS } from './refinements.ts';

type Schema = Record<string, any>;
const roots: Record<string, z.ZodType> = {};
for (const module of [address, broker, signaling, direct, server, envelope, push]) {
    for (const [name, value] of Object.entries(module)) {
        if (name.endsWith('Schema') && value instanceof z.ZodType && name !== 'LoginStartQuerySchema') {
            roots[name] = value;
        }
    }
}
/*
 * The closed vocabularies of the daemon's own domain, so a Swift switch over one stops compiling when
 * a case is added instead of falling into a default. Their object schemas stay out: the app reads the
 * plan document through the typed roots below and the rest through the dynamic `WireSchema` tables.
 */
const vocabularies: Record<string, z.ZodType> = {};
// Open on the wire, so its Swift enum holds the kinds this version knows by name and a newer one decodes as nil.
const KnownAgentKindSchema = z.enum(KNOWN_AGENT_KINDS);
for (const module of [agent, task, plan, chat]) {
    for (const [name, rawValue] of Object.entries(module)) {
        const value = rawValue === agent.AgentKindSchema ? KnownAgentKindSchema : rawValue;
        if (name.endsWith('Schema') && value instanceof z.ZodEnum) {
            vocabularies[name] = value;
            roots[name] = value;
        }
    }
}
/*
 * What a newer machine may add without the app refusing the page, read from the stamps on the schemas themselves
 * (`src/tolerance.ts` and the chat contracts), so the TypeScript reader and these Swift types degrade the same values.
 * A vocabulary of `cases` keeps its Swift cases beside `unknown(String)`, so a switch over one still stops compiling when
 * a case is added; a list that already names `unknown` reads a newer word as that. One of `strings` is any string on
 * the wire, marked `x-open-enum`.
 */
function openWordsOf(zodSchema: object): 'cases' | 'strings' | null {
    const stamp = wireStampOf(zodSchema);

    return stamp?.open === 'values' ? stamp.words : null;
}
const schemas: Record<string, Schema> = {};
function stampRefinements(zodSchema: object, jsonSchema: Schema, where: string): void {
    const refinements = refinementsOf(zodSchema, where);
    if (refinements?.length) {
        jsonSchema['x-refinements'] = refinements;
    }
}
function stampOpenValues(zodSchema: object, jsonSchema: Schema): void {
    if (openWordsOf(zodSchema) === 'cases') {
        jsonSchema['x-open-values'] = true;
    }
}
for (const [name, schema] of Object.entries(roots)) {
    schemas[name] = z.toJSONSchema(schema, {
        io: 'input',
        unrepresentable: 'throw',
        override: ({ zodSchema, jsonSchema, path }) => {
            stampRefinements(zodSchema, jsonSchema, `${name} ${path.join('.')}`);
            stampOpenValues(zodSchema, jsonSchema);
        }
    });
}
function canonical(schema: Schema): string {
    return JSON.stringify(schema, (key, value) => (key === '$schema' ? undefined : value));
}
const names = new Map(
    Object.entries(schemas).map(([name, schema]) => [canonical(schema), name.replace(/Schema$/, '') === 'Error' ? 'WireError' : name.replace(/Schema$/, '')])
);
const declarations = new Map<string, string>();
// Off for the typed hot paths, which the client validated as a whole frame before anything decodes them.
let validatingStructs = true;
// The key `WireSchema` sets on a member of an open union it could not read, `WireSchema.unknownMark` in Swift.
const UNKNOWN_MARK = 'x-unknown';
function camel(name: string): string {
    return name.replace(/[-. ]+(\w)/g, (_match, letter) => letter.toUpperCase());
}
function identifier(name: string): string {
    // `self` would assign to the instance itself.
    return `\`${name === 'self' ? 'itself' : camel(name)}\``;
}
function nullable(schema: Schema): Schema | undefined {
    return Array.isArray(schema.type) && schema.type.includes('null')
        ? { ...schema, type: schema.type.find((type: string) => type !== 'null') }
        : schema.anyOf?.length === 2 && schema.anyOf.some((entry: Schema) => entry.type === 'null')
          ? schema.anyOf.find((entry: Schema) => entry.type !== 'null')
          : undefined;
}
function typeOf(schema: Schema, suggested: string, force = false): string {
    if (schema['x-ref']) {
        return refNames.get(schema['x-ref'])!;
    }
    const inner = nullable(schema);
    if (inner) {
        return `${typeOf(inner, suggested)}?`;
    }
    const named = names.get(canonical(schema));
    const name = named ?? suggested;
    if (named && !force && declarations.has(name)) {
        return name;
    }
    if (schema.enum && schema['x-open-values']) {
        declarations.set(name, openValuesSource(name, schema.enum));
        return name;
    }
    if (schema.enum) {
        declarations.set(
            name,
            `public enum ${name}: String, CaseIterable, Codable, Sendable, Equatable {\n${schema.enum.map((value: string) => `    case ${identifier(value)} = ${JSON.stringify(value)}`).join('\n')}\n}`
        );
        return name;
    }
    if (schema.type === 'object') {
        if (!schema.properties && schema.additionalProperties && typeof schema.additionalProperties === 'object') {
            return `[String: ${typeOf(schema.additionalProperties, name + 'Value')}]`;
        }
        if (declarations.has(name)) {
            return name;
        }
        declarations.set(name, '');
        const properties = Object.entries(schema.properties ?? {}).map(([key, child]) => {
            const value = child as Schema;
            const optional = !schema.required?.includes(key) && value.default === undefined;
            const isNullable = !!nullable(value);
            const base = typeOf(nullable(value) ?? value, name + key.charAt(0).toUpperCase() + key.slice(1));
            const type = optional && isNullable ? `Presence<${base}>` : optional || isNullable ? `${base}?` : base;
            return { key, value, optional, isNullable, base, type };
        });
        const schemaName = validatingStructs ? Object.entries(schemas).find(([, value]) => canonical(value) === canonical(schema))?.[0] : undefined;
        const fields = properties.map(({ key, type }) => `    public let ${identifier(key)}: ${type}`).join('\n');
        const parameters = properties
            .map(
                ({ key, type, value, optional, isNullable }) =>
                    `${identifier(key)}: ${type}${optional ? (isNullable ? ' = .missing' : ' = nil') : value.const !== undefined ? ` = ${JSON.stringify(value.const)}` : ''}`
            )
            .join(', ');
        const assignment = properties.map(({ key }) => `        self.${identifier(key)} = ${identifier(key)}`).join('\n');
        const decoding = properties
            .map(({ key, value, optional, isNullable, base, type }) => {
                const lossy = (nullable(value) ?? value)['x-lossy-items'] === true && value.default === undefined && !(optional && isNullable);
                const lossyRead = `container.decodeLossy(${base}.self, forKey: .${identifier(key)})`;
                const expression = lossy
                    ? optional
                        ? `try container.contains(.${identifier(key)}) ? ${lossyRead} : nil`
                        : isNullable
                          ? `try container.decodeNil(forKey: .${identifier(key)}) ? nil : ${lossyRead}`
                          : `try ${lossyRead}`
                    : value.default !== undefined
                      ? `try container.decodeIfPresent(${base}.self, forKey: .${identifier(key)}) ?? ${JSON.stringify(value.default)}`
                      : optional && isNullable
                        ? `try container.contains(.${identifier(key)}) ? (container.decodeNil(forKey: .${identifier(key)}) ? .null : .value(container.decode(${base}.self, forKey: .${identifier(key)}))) : .missing`
                        : optional
                          ? `try container.decodeIfPresent(${base}.self, forKey: .${identifier(key)})`
                          : `try container.decode(${type}.self, forKey: .${identifier(key)})`;
                return `        ${identifier(key)} = ${expression}`;
            })
            .join('\n');
        const encoding = properties
            .map(({ key, optional, isNullable }) =>
                optional && isNullable
                    ? `        switch ${identifier(key)} {\n        case .missing: break\n        case .null: try container.encodeNil(forKey: .${identifier(key)})\n        case .value(let value): try container.encode(value, forKey: .${identifier(key)})\n        }`
                    : `        try container.${optional ? 'encodeIfPresent' : 'encode'}(${identifier(key)}, forKey: .${identifier(key)})`
            )
            .join('\n');
        declarations.set(
            name,
            `public struct ${name}: Codable, Sendable, Equatable {\n${fields}\n\n    public init(${parameters}) {\n${assignment}\n    }\n\n    public init(from decoder: Decoder) throws {\n${schemaName ? `        _ = try WireSchema.validate(${JSON.stringify(schemaName)}, JSONValue(from: decoder))\n` : ''}        ${properties.length ? 'let container' : '_'} = try decoder.container(keyedBy: CodingKeys.self)\n${decoding}\n    }\n\n    public func encode(to encoder: Encoder) throws {\n        ${properties.length ? 'var container' : '_'} = encoder.container(keyedBy: CodingKeys.self)\n${encoding}\n    }\n\n    private enum CodingKeys: String, CodingKey {\n${properties.length ? properties.map(({ key }) => `        case ${identifier(key)} = ${JSON.stringify(key)}`).join('\n') : '        case unused'}\n    }\n}`
        );
        return name;
    }
    const members = schema.oneOf ?? schema.anyOf;
    if (members) {
        if (declarations.has(name)) {
            return name;
        }
        declarations.set(name, '');
        const tag = Object.keys(members[0]?.properties ?? {}).find((key) => members.every((member: Schema) => member.properties?.[key]?.const !== undefined));
        const cases = members.map((member: Schema, index: number) => ({
            type: typeOf(member, `${name}Variant${index}`),
            label: tag ? String(member.properties[tag].const) : `variant${index}`
        }));
        if (schema['x-open-union']) {
            declarations.set(name, openUnionSource(name, schema['x-open-union'], members, cases));
            return name;
        }
        const decoding = tag
            ? `        let container = try decoder.container(keyedBy: Tag.self)\n        switch try container.decode(${typeof members[0].properties[tag].const === 'boolean' ? 'Bool' : 'String'}.self, forKey: .value) {\n${cases.map(({ label, type }: any) => `        case ${JSON.stringify(members[cases.findIndex((entry: any) => entry.label === label)].properties[tag].const)}: self = .${identifier(label)}(try ${type}(from: decoder))`).join('\n')}${typeof members[0].properties[tag].const === 'boolean' && cases.length === 2 ? '' : `\n        default: throw WireValidationError.invalid("Unknown ${name} tag")`}\n        }`
            : `${cases.map(({ label, type }: any) => `        if let value = try? ${type}(from: decoder) { self = .${identifier(label)}(value); return }`).join('\n')}\n        throw WireValidationError.invalid("Invalid ${name}")`;
        declarations.set(
            name,
            `public enum ${name}: Codable, Sendable, Equatable {\n${cases.map(({ label, type }: any) => `    case ${identifier(label)}(${type})`).join('\n')}\n\n    public init(from decoder: Decoder) throws {\n${decoding}\n    }\n\n    public func encode(to encoder: Encoder) throws {\n        switch self {\n${cases.map(({ label }: any) => `        case .${identifier(label)}(let value): try value.encode(to: encoder)`).join('\n')}\n        }\n    }\n${tag ? `\n    private enum Tag: String, CodingKey { case value = ${JSON.stringify(tag)} }\n` : ''}}`
        );
        return name;
    }
    if (schema.type === 'array') {
        return `[${typeOf(schema.items, suggested + 'Item')}]`;
    }
    if (schema.type === 'string' || typeof schema.const === 'string') {
        return 'String';
    }
    if (schema.type === 'integer') {
        return 'Int64';
    }
    if (schema.type === 'number') {
        return 'Double';
    }
    if (schema.type === 'boolean' || typeof schema.const === 'boolean') {
        return 'Bool';
    }
    // A value of more than one primitive type, such as a model option that is a word or a switch.
    if (Object.keys(schema).every((key) => ['$schema', 'default'].includes(key)) || Array.isArray(schema.type)) {
        return 'JSONValue';
    }
    throw new Error(`Unsupported schema ${suggested}: ${JSON.stringify(schema)}`);
}
function openValuesSource(name: string, values: string[]): string {
    const fallback = values.includes('unknown') ? '.`unknown`' : '.unknown(rawValue)';
    const extra = values.includes('unknown') ? '' : '\n    /// A word of a newer machine.\n    case unknown(String)';
    const rawValues = values.map((value) => `        case .${identifier(value)}: ${JSON.stringify(value)}`);
    if (!values.includes('unknown')) {
        rawValues.push('        case .unknown(let value): value');
    }
    return `public enum ${name}: RawRepresentable, Codable, Sendable, Equatable, Hashable {
${values.map((value) => `    case ${identifier(value)}`).join('\n')}${extra}

    public init(rawValue: String) {
        switch rawValue {
${values.map((value) => `        case ${JSON.stringify(value)}: self = .${identifier(value)}`).join('\n')}
        default: self = ${fallback}
        }
    }

    public var rawValue: String {
        switch self {
${rawValues.join('\n')}
        }
    }

    public init(from decoder: Decoder) throws {
        self.init(rawValue: try decoder.singleValueContainer().decode(String.self))
    }

    public func encode(to encoder: Encoder) throws {
        var container = encoder.singleValueContainer()
        try container.encode(rawValue)
    }
}`;
}
/*
 * A member the interpreter marked, or one these decoders cannot read, becomes `unknown`: the fields every member
 * shares and the member as it came, so it shows in its place and encodes back unchanged.
 */
function openUnionSource(name: string, open: { tag: string; base: string[] }, members: Schema[], cases: { label: string; type: string }[]): string {
    if (cases.some(({ label }) => label === 'unknown') || members.some((member) => member.properties?.[open.tag]?.const === undefined)) {
        throw new Error(`${name} cannot be an open union: every member needs a ${open.tag} literal and none may be called unknown`);
    }
    const unknown = `${name}Unknown`;
    const fields = [
        ...open.base.map((key) => {
            const property = members[0].properties[key];
            const inner = nullable(property);
            const type = typeOf(inner ?? property, unknown + pascal(key));
            return { key, type: inner ? `${type}?` : type };
        }),
        { key: open.tag, type: 'String' }
    ];
    const member = (label: string, value: string) => `.${identifier(label)}(${value})`;
    const decodeUnknown = member('unknown', `try ${unknown}(from: decoder)`);
    const union = `public enum ${name}: Codable, Sendable, Equatable {
${cases.map(({ label, type }) => `    case ${identifier(label)}(${type})`).join('\n')}
    case \`unknown\`(${unknown})

    public init(from decoder: Decoder) throws {
        let container = try decoder.container(keyedBy: Tag.self)
        let tag = try container.decode(String.self, forKey: .value)
        guard !container.contains(.unknown) else {
            self = ${decodeUnknown}
            return
        }
        do {
            switch tag {
${cases.map(({ label, type }, index) => `            case ${JSON.stringify(members[index].properties[open.tag].const)}: self = ${member(label, `try ${type}(from: decoder)`)}`).join('\n')}
            default: self = ${decodeUnknown}
            }
        } catch {
            self = ${decodeUnknown}
        }
    }

    public func encode(to encoder: Encoder) throws {
        switch self {
${[...cases.map(({ label }) => label), 'unknown'].map((label) => `        case .${identifier(label)}(let value): try value.encode(to: encoder)`).join('\n')}
        }
    }

    private enum Tag: String, CodingKey {
        case value = ${JSON.stringify(open.tag)}
        case unknown = ${JSON.stringify(UNKNOWN_MARK)}
    }
}`;
    const struct = `/// A member of \`${name}\` this app cannot read, kept as the machine sent it.
public struct ${unknown}: Codable, Sendable, Equatable {
${fields.map(({ key, type }) => `    public let ${identifier(key)}: ${type}`).join('\n')}
    public let raw: JSONValue

    public init(from decoder: Decoder) throws {
        let container = try decoder.container(keyedBy: CodingKeys.self)
${fields.map(({ key, type }) => `        ${identifier(key)} = try container.decode(${type}.self, forKey: .${identifier(key)})`).join('\n')}
        var value = try JSONValue(from: decoder)
        if case .object(var object) = value {
            object.removeValue(forKey: WireSchema.unknownMark)
            value = .object(object)
        }
        raw = value
    }

    public func encode(to encoder: Encoder) throws {
        try raw.encode(to: encoder)
    }

    private enum CodingKeys: String, CodingKey {
${fields.map(({ key }) => `        case ${identifier(key)} = ${JSON.stringify(key)}`).join('\n')}
    }
}`;
    declarations.set(unknown, struct);
    return union;
}
for (const [name, schema] of Object.entries(schemas)) {
    const clean = name === 'ErrorSchema' ? 'WireError' : name.replace(/Schema$/, '');
    const type = typeOf(schema, clean, true);
    if (type !== clean) {
        declarations.set(clean, `public typealias ${clean} = ${type}`);
    }
}
const INT_CONSTANTS = new Set([
    'directPieceChars',
    'bytesReplyKind',
    'bytesReplyMaxBytes',
    'liveFrameKind',
    'liveFrameMaxBytes',
    'chatModelMaxBytes',
    'chatRequestsPerChat',
    'chatAttachmentsMaxCount',
    'chatAttachmentsMaxBytes',
    'toolOutputTail',
    'directWindows',
    'directStreamMaxBytes',
    'directStreamPayloadMaxBytes',
    'directClientDeflateMinBytes'
]);
const constants = {
    protocolVersion: PROTOCOL_VERSION,
    leanChatsFeature: LEAN_CHATS_FEATURE,
    bytesChunkMax: BYTES_CHUNK_MAX,
    pushMaxAgeMs: push.PUSH_MAX_AGE_MS,
    pushWidgetApprovalMax: push.PUSH_WIDGET_APPROVAL_MAX,
    pushMaxClockSkewMs: push.PUSH_MAX_CLOCK_SKEW_MS,
    pushHKDFSalt: signing.PUSH_HKDF_SALT,
    bytesReadMaxBytes: BYTES_READ_MAX_BYTES,
    chatModelMaxBytes: CHAT_MODEL_MAX_BYTES,
    chatRequestsPerChat: chat.CHAT_REQUEST_LIMITS.perChat,
    chatAttachmentsMaxCount: chat.CHAT_ATTACHMENTS_MAX_COUNT,
    chatAttachmentsMaxBytes: chat.CHAT_ATTACHMENTS_MAX_BYTES,
    toolOutputTail: TOOL_OUTPUT_TAIL,
    bytesReplyKind: BYTES_REPLY_KIND,
    bytesReplyMaxBytes: BYTES_REPLY_MAX_BYTES,
    liveFrameKind: LIVE_FRAME_KIND,
    liveFrameMaxBytes: LIVE_FRAME_MAX_BYTES,
    directChannelLabel: direct.DIRECT_CHANNEL_LABEL,
    directBulkChannelLabel: direct.DIRECT_BULK_CHANNEL_LABEL,
    directBulk: direct.DIRECT_BULK,
    directRestart: direct.DIRECT_RESTART,
    directEarlyFrame: direct.DIRECT_EARLY_FRAME,
    directPieceChars: direct.DIRECT_PIECE_CHARS,
    directCompression: direct.DIRECT_COMPRESSION,
    directStreamCompression: direct.DIRECT_STREAM_COMPRESSION,
    directWindowsCompression: direct.DIRECT_WINDOWS_COMPRESSION,
    directWindows: direct.DIRECT_WINDOWS,
    directStreamMaxBytes: direct.DIRECT_STREAM_MAX_BYTES,
    directStreamPayloadMaxBytes: direct.DIRECT_STREAM_PAYLOAD_MAX_BYTES,
    directClientDeflateMinBytes: direct.DIRECT_CLIENT_DEFLATE_MIN_BYTES,
    directPingIdleMs: liveness.DIRECT_PING_IDLE_MS,
    directPingTimeoutMs: liveness.DIRECT_PING_TIMEOUT_MS,
    directPingTickMs: liveness.DIRECT_PING_TICK_MS,
    addressBookURL: address.ADDRESS_BOOK_URL,
    appRedirectURI: address.APP_REDIRECT_SCHEME_URI,
    accountDeleteWord: address.ACCOUNT_DELETE_WORD
};
const constantSource = Object.entries(constants)
    .map(
        ([name, value]) =>
            `    public static let ${name}: ${typeof value === 'string' ? 'String' : name === 'protocolVersion' ? 'Int64' : INT_CONSTANTS.has(name) ? 'Int' : 'Double'} = ${JSON.stringify(value)}`
    )
    .join('\n');
/*
 * A vocabulary of `strings` is any string on the wire: a released app validates whole replies, so one closed literal
 * it never saw would refuse every `chat.list` or `project.open` holding it. Its known words ride along as `x-open-enum`
 * until `schemas.json` is written, so two vocabularies never look like one shape and share a Swift name.
 */
function knownWordsOf(zodSchema: object): readonly string[] | null {
    const stamp = wireStampOf(zodSchema);

    return stamp?.open === 'values' && stamp.words === 'strings' ? stamp.known : null;
}
/*
 * A union a newer machine may extend with a member, or with a value inside one. The app keeps a member it cannot read in
 * its place, marked with `UNKNOWN_MARK`, as long as the tag and the fields in `base` hold; both the schema interpreter
 * and the generated decoders read this stamp, so the two degrade the same member.
 */
function openUnionOf(zodSchema: object): { tag: string; base: readonly string[] } | null {
    const stamp = wireStampOf(zodSchema);

    return stamp?.open === 'union' ? stamp : null;
}
// A list of which the app leaves out an element it cannot read; an array of an open union is one too, for a member without the shared fields.
function isLossyArray(zodSchema: unknown): boolean {
    return (
        (typeof zodSchema === 'object' && zodSchema !== null && wireStampOf(zodSchema)?.open === 'items') ||
        (zodSchema instanceof z.ZodArray && openUnionOf(zodSchema.element) !== null)
    );
}
// A field that reads as absent when its value does not, as a `.catch(undefined)` says on this side of the wire.
function readsAsAbsent(zodSchema: object): boolean {
    return (
        zodSchema instanceof z.ZodCatch &&
        zodSchema.def.catchValue({ error: { issues: [] }, input: undefined, value: undefined, issues: [] } as never) === undefined
    );
}
// Keep the complete daemon API dynamic: thousands of nested Swift declarations slow every app build.
const apiRoots: Record<string, z.ZodType> = {};
// Sorted, so the generated files do not move when an area file adds a request.
const requestNames = Object.keys(REQUEST_SCHEMAS).sort() as (keyof typeof REQUEST_SCHEMAS)[];
const eventNames = Object.keys(EVENT_SCHEMAS).sort() as (keyof typeof EVENT_SCHEMAS)[];
for (const name of requestNames) {
    const pair = REQUEST_SCHEMAS[name];
    apiRoots[`request.${name}.payload`] = pair.payload;
    apiRoots[`request.${name}.result`] = pair.result;
}
for (const name of eventNames) {
    apiRoots[`event.${name}`] = EVENT_SCHEMAS[name];
}
for (const [name, schema] of Object.entries(apiRoots)) {
    roots[name] = schema;
    schemas[name] = z.toJSONSchema(schema, {
        io: 'input',
        unrepresentable: 'throw',
        override: ({ zodSchema, jsonSchema, path }) => {
            const known = knownWordsOf(zodSchema);
            if (known) {
                jsonSchema['x-open-enum'] = [...known];
                delete jsonSchema.enum;
            }
            // Only what a machine sends degrades; what the app sends goes whole or not at all.
            const open = name.endsWith('.payload') ? null : openUnionOf(zodSchema);
            if (open) {
                jsonSchema['x-open-union'] = { tag: open.tag, base: [...open.base] };
            }
            if (!name.endsWith('.payload') && isLossyArray(zodSchema)) {
                jsonSchema['x-lossy-items'] = true;
            }
            if (!name.endsWith('.payload') && readsAsAbsent(zodSchema)) {
                jsonSchema['x-catch'] = true;
            }
            if (!name.endsWith('.payload')) {
                stampOpenValues(zodSchema, jsonSchema);
            }
            stampRefinements(zodSchema, jsonSchema, `${name} ${path.join('.')}`);
            if (zodSchema instanceof z.ZodPipe && zodSchema.in === CameraSchema) {
                jsonSchema['x-output-null'] = true;
            }
            if (zodSchema === CanvasNodeSchema || zodSchema === ProjectViewSchema) {
                const isNode = zodSchema === CanvasNodeSchema;
                const raw = { id: 'future-id', kind: 'future-kind' };
                jsonSchema['x-project-entry'] = {
                    knownKinds: isNode ? NodeKindSchema.options : PROJECT_VIEW_KINDS,
                    template: (isNode ? CanvasNodeSchema : ProjectViewSchema).parse(raw),
                    node: isNode
                };
            }
        }
    });
}
if (UNNAMED_REFINEMENTS.length > 0) {
    throw new Error(`Name these refinements in scripts/refinements.ts:\n${[...new Set(UNNAMED_REFINEMENTS)].join('\n')}`);
}
/*
 * The payloads the app reads on its hot paths become structs, so a renamed field stops the app's build instead of
 * reading as an empty string. They come from the API's own JSON Schemas, open vocabularies included, so a newer
 * machine's word still decodes. A `$ref` reaches the recursive blocks of an intelligent UI reply, which the app reads as
 * JSON, so it becomes `{}`. The plan document is the one tree typed: its `$ref` is inlined where it first appears and
 * a repeat inside itself becomes an `x-ref`, which `typeOf` answers with the name of the struct being declared.
 */
interface RefScope {
    defs: Record<string, unknown>;
    active: string[];
}
function typedSchema(value: unknown, scope?: RefScope): any {
    if (Array.isArray(value)) {
        return value.map((child) => typedSchema(child, scope));
    }
    if (!value || typeof value !== 'object') {
        return value;
    }
    if ('$ref' in value) {
        const ref = String(value.$ref);
        if (!scope) {
            return {};
        }
        if (scope.active.includes(ref)) {
            return { 'x-ref': ref };
        }
        return typedSchema(scope.defs[ref.split('/').pop()!], { defs: scope.defs, active: [...scope.active, ref] });
    }
    const words = 'anyOf' in value ? wordsOf(value.anyOf) : undefined;
    if (words) {
        return { type: 'string', enum: words };
    }
    return Object.fromEntries(
        Object.entries(value)
            .filter(([key]) => key !== '$defs' && key !== '$schema')
            .map(([key, child]) => [key, typedSchema(child, scope)])
    );
}
// Members that are only words, such as a node kind next to the literal `unknown`, are one enum in Swift.
function wordsOf(members: unknown): string[] | undefined {
    if (!Array.isArray(members) || members.length < 2) {
        return undefined;
    }
    const words: string[] = [];
    for (const member of members) {
        const plain =
            member && typeof member === 'object' && member.type === 'string' && Object.keys(member).every((key) => ['type', 'enum', 'const'].includes(key));
        if (!plain) {
            return undefined;
        }
        words.push(...(member.enum ?? [member.const]));
    }
    return words;
}
function typedSource(source: string): any {
    const schema = schemas[source];
    return typedSchema(schema, source.includes('.plan.') ? { defs: schema.$defs ?? {}, active: [] } : undefined);
}
// The Swift name of each `x-ref` in the typed schemas, filled in once the struct it points at is named.
const refNames = new Map<string, string>();
function pascal(word: string): string {
    return camel(word).charAt(0).toUpperCase() + camel(word).slice(1);
}
// The fourth member names properties the app keeps as JSON, because it merges and saves them whole.
const typedRoots: [name: string, source: string, path: (string | number)[], keep?: string[]][] = [
    ['ChatItem', 'request.chat.attach.result', ['properties', 'items', 'items']],
    ['ChatInfo', 'request.chat.attach.result', ['properties', 'info']],
    ['ChatEvent', 'request.chat.attach.result', ['properties', 'events', 'items']],
    ['ChatHistoryPage', 'request.chat.attach.result', ['properties', 'history']],
    ['ChatAttachResult', 'request.chat.attach.result', []],
    ['ChatHistoryResult', 'request.chat.history.result', []],
    ['ChatEventEnvelope', 'event.chat.event', []],
    ['SessionAgent', 'event.session.status', ['properties', 'agent', 'anyOf', 0]],
    ['SessionStatusEvent', 'event.session.status', []],
    ['GitStatusFile', 'request.git.status.result', ['properties', 'files', 'items']],
    ['GitStatus', 'request.git.status.result', []],
    ['GitStatusEvent', 'event.git.status', []],
    ['ProjectSummary', 'event.project.summary', ['properties', 'summary']],
    ['EndpointInfo', 'request.endpoint.info.result', []],
    ['EndpointChangedEvent', 'event.endpoint.changed', []],
    ['EndpointUpdate', 'request.endpoint.info.result', ['properties', 'update']],
    ['EndpointUpdateChangedEvent', 'event.endpoint.updateChanged', []],
    ['EndpointInstallUpdateResult', 'request.endpoint.installUpdate.result', []],
    ['MachineWork', 'request.endpoint.installUpdate.result', ['properties', 'ending']],
    ['LanDoor', 'request.endpoint.info.result', ['properties', 'lan', 'anyOf', 0]],
    ['KeepAwakeMode', 'request.endpoint.info.result', ['properties', 'keepAwake']],
    ['ProcessesSubscribeResult', 'request.processes.subscribe.result', []],
    ['ProcessSample', 'event.processes.sample', []],
    ['ProcessMachine', 'event.processes.sample', ['properties', 'machine']],
    ['ProcessGroup', 'event.processes.sample', ['properties', 'groups', 'items']],
    ['ProcessGroupKind', 'event.processes.sample', ['properties', 'groups', 'items', 'properties', 'kind']],
    ['ProcessRow', 'event.processes.sample', ['properties', 'groups', 'items', 'properties', 'processes', 'items']],
    ['ProcessPoint', 'event.processes.sample', ['properties', 'fine', 'anyOf', 0]],
    ['ProcessesAlerts', 'event.processes.alerts', []],
    ['ProcessAlert', 'event.processes.alerts', ['properties', 'alerts', 'items']],
    ['ProcessAlertKind', 'event.processes.alerts', ['properties', 'alerts', 'items', 'properties', 'kind']],
    ['VolumeAlert', 'event.processes.alerts', ['properties', 'volumes', 'items']],
    ['LaunchesDocument', 'request.launches.read.result', []],
    ['LaunchConfigEntry', 'request.launches.read.result', ['properties', 'launches', 'items']],
    ['LaunchConfigKind', 'request.launches.read.result', ['properties', 'launches', 'items', 'properties', 'kind']],
    ['LaunchConfigOverlay', 'request.launches.read.result', ['properties', 'launches', 'items', 'properties', 'overlay']],
    ['LaunchStatus', 'event.launch.status', []],
    ['LaunchState', 'event.launch.status', ['properties', 'state']],
    ['LaunchListResult', 'request.launch.list.result', []],
    ['LaunchStartResult', 'request.launch.start.result', []],
    ['LaunchHeld', 'request.launch.start.result', ['properties', 'held', 'items']],
    ['LaunchBusy', 'request.launch.start.result', ['properties', 'busy']],
    // The cards are read one by one, so a card of a newer machine this app cannot read stays out alone.
    ['LaunchApprovals', 'event.launch.approvals', [], ['approvals']],
    ['LaunchApproval', 'event.launch.approvals', ['properties', 'approvals', 'items']],
    ['LaunchApproveResult', 'request.launch.approve.result', []],
    ['LaunchesDetectResult', 'request.launches.detect.result', []],
    ['LaunchSuggestion', 'request.launches.detect.result', ['properties', 'suggestions', 'items']],
    ['LaunchConfig', 'request.launches.detect.result', ['properties', 'suggestions', 'items', 'properties', 'launch']],
    ['LaunchSuggestionSource', 'request.launches.detect.result', ['properties', 'suggestions', 'items', 'properties', 'source']],
    ['GitReposResult', 'request.git.repos.result', []],
    ['GitRepo', 'request.git.repos.result', ['properties', 'repos', 'items']],
    ['WorktreeListResult', 'request.git.worktree-list.result', []],
    ['Worktree', 'request.git.worktree-list.result', ['properties', 'worktrees', 'items']],
    ['WorktreeWork', 'request.git.worktree-list.result', ['properties', 'worktrees', 'items', 'properties', 'work']],
    ['WorktreeAddResult', 'request.git.worktree-add.result', []],
    ['WorktreeRemoveResult', 'request.git.worktree-remove.result', []],
    ['WorktreeMergeResult', 'request.git.worktree-merge.result', []],
    ['GitProgressEvent', 'event.git.progress', []],
    ['RoutineListResult', 'request.routine.list.result', []],
    ['RoutineEntry', 'request.routine.list.result', ['properties', 'routines', 'items']],
    ['Routine', 'request.routine.list.result', ['properties', 'routines', 'items', 'properties', 'routine']],
    ['RoutineSchedule', 'request.routine.list.result', ['properties', 'routines', 'items', 'properties', 'routine', 'oneOf', 0, 'properties', 'schedule']],
    ['RoutineLocal', 'request.routine.list.result', ['properties', 'routines', 'items', 'properties', 'local']],
    ['RoutineHeld', 'request.routine.list.result', ['properties', 'routines', 'items', 'properties', 'held']],
    ['RoutineMadeBy', 'request.routine.list.result', ['properties', 'routines', 'items', 'properties', 'madeBy']],
    ['RoutineRun', 'request.routine.list.result', ['properties', 'routines', 'items', 'properties', 'runs', 'items']],
    ['RoutineRunKind', 'request.routine.list.result', ['properties', 'routines', 'items', 'properties', 'runs', 'items', 'properties', 'kind']],
    ['RoutineRunState', 'request.routine.list.result', ['properties', 'routines', 'items', 'properties', 'runs', 'items', 'properties', 'state']],
    ['RoutineSkip', 'request.routine.list.result', ['properties', 'routines', 'items', 'properties', 'runs', 'items', 'properties', 'skipped']],
    ['RoutineRunNowResult', 'request.routine.runNow.result', []],
    ['ArtifactListResult', 'request.artifact.list.result', []],
    ['ArtifactSummary', 'request.artifact.list.result', ['properties', 'artifacts', 'items']],
    ['ArtifactVersion', 'request.artifact.list.result', ['properties', 'artifacts', 'items', 'properties', 'latest']],
    ['ArtifactFile', 'request.artifact.list.result', ['properties', 'artifacts', 'items', 'properties', 'latest', 'properties', 'files', 'items']],
    ['ArtifactProvenance', 'request.artifact.list.result', ['properties', 'artifacts', 'items', 'properties', 'latest', 'properties', 'provenance']],
    ['ArtifactOrigin', 'request.artifact.list.result', ['properties', 'artifacts', 'items', 'properties', 'latest', 'properties', 'origin']],
    ['ArtifactGetResult', 'request.artifact.get.result', []],
    ['Artifact', 'request.artifact.get.result', ['properties', 'artifact']],
    ['ArtifactChangedEvent', 'event.artifact.changed', []],
    ['DraftListResult', 'request.draft.list.result', []],
    ['StoredDraft', 'request.draft.list.result', ['properties', 'drafts', 'items']],
    ['DraftContent', 'request.draft.list.result', ['properties', 'drafts', 'items', 'properties', 'draft', 'anyOf', 0]],
    ['DraftSetResult', 'request.draft.set.result', []],
    ['PlanListResult', 'request.plan.list.result', []],
    ['PlanOfChat', 'request.plan.list.result', ['properties', 'plans', 'items']],
    ['StoredPlan', 'request.plan.list.result', ['properties', 'plans', 'items', 'properties', 'plan']],
    ['StoredPlanMeta', 'request.plan.list.result', ['properties', 'plans', 'items', 'properties', 'plan', 'properties', 'meta']],
    ['StoredPlanItem', 'request.plan.list.result', ['properties', 'plans', 'items', 'properties', 'plan', 'properties', 'items', 'items']],
    ['StoredPlanSection', 'request.plan.list.result', ['properties', 'plans', 'items', 'properties', 'plan', 'properties', 'items', 'items', 'oneOf', 0]],
    ['StoredPlanText', 'request.plan.list.result', ['properties', 'plans', 'items', 'properties', 'plan', 'properties', 'items', 'items', 'oneOf', 1]],
    ['StoredPlanStep', 'request.plan.list.result', ['properties', 'plans', 'items', 'properties', 'plan', 'properties', 'items', 'items', 'oneOf', 2]],
    ['PlanApplyResult', 'request.plan.apply.result', []],
    ['PlanChangedEvent', 'event.plan.changed', []],
    ['PlanRemovedEvent', 'event.plan.removed', []],
    ['PlanCreatedEvent', 'event.plan.created', []],
    ['TaskListResult', 'request.task.list.result', []],
    ['AgentTask', 'request.task.list.result', ['properties', 'tasks', 'items']],
    ['AgentTaskResult', 'request.task.list.result', ['properties', 'tasks', 'items', 'properties', 'result', 'anyOf', 0]],
    ['AgentTaskPaused', 'request.task.list.result', ['properties', 'tasks', 'items', 'properties', 'paused']],
    ['AgentTaskBackground', 'request.task.list.result', ['properties', 'tasks', 'items', 'properties', 'background']],
    ['TaskChangedEvent', 'event.task.changed', []],
    ['ServerHelloResult', 'request.server.hello.result', []],
    ['FsListResult', 'request.fs.list.result', []],
    ['FsEntry', 'request.fs.list.result', ['properties', 'entries', 'items']],
    ['FsEntryKind', 'request.fs.list.result', ['properties', 'entries', 'items', 'properties', 'kind']],
    ['FsBrowseResult', 'request.fs.browse.result', []],
    ['ClientListResult', 'request.client.list.result', []],
    ['ConnectedClient', 'request.client.list.result', ['properties', 'clients', 'items']],
    ['FsReadResult', 'request.fs.read.result', []],
    ['FsWriteResult', 'request.fs.write.result', []],
    ['FsChangedEvent', 'event.fs.changed', []],
    ['FsSearchResult', 'request.fs.search.result', []],
    ['FsGrepResult', 'request.fs.grep.result', []],
    ['FsGrepMatch', 'request.fs.grep.result', ['properties', 'matches', 'items']],
    ['GitConflictsResult', 'request.git.conflicts.result', []],
    ['GitConflictEntry', 'request.git.conflicts.result', ['properties', 'files', 'items']],
    ['GitConflictKind', 'request.git.conflicts.result', ['properties', 'files', 'items', 'properties', 'kind']],
    ['GitOperationKind', 'request.git.conflicts.result', ['properties', 'operation', 'anyOf', 0]],
    ['GitConflictDetail', 'request.git.conflict.result', []],
    ['GitDiffOmitted', 'request.git.conflict.result', ['properties', 'omitted']],
    ['GitResolveAiResult', 'request.git.resolveAi.result', []],
    ['GitResolveAiBlock', 'request.git.resolveAi.result', ['properties', 'blocks', 'items']],
    ['GitDiffResult', 'request.git.diff.result', []],
    ['GitDiffFile', 'request.git.diff.result', ['properties', 'files', 'items']],
    ['GitDiffKind', 'request.git.diff.result', ['properties', 'kind']],
    ['GitCommit', 'request.git.log.result', ['properties', 'commits', 'items']],
    ['GitLogResult', 'request.git.log.result', []],
    ['GitRefsResult', 'request.git.refs.result', []],
    ['GitRef', 'request.git.refs.result', ['properties', 'refs', 'items']],
    ['GitRefKind', 'request.git.refs.result', ['properties', 'refs', 'items', 'properties', 'kind']],
    ['GitStash', 'request.git.refs.result', ['properties', 'stashes', 'items']],
    ['GitCapabilitiesResult', 'request.git.capabilities.result', []],
    ['GitActionResult', 'request.git.action.result', []],
    ['GitActionCommit', 'request.git.action.result', ['properties', 'commit']],
    ['GitSuggestMessageResult', 'request.git.suggestMessage.result', []],
    ['GitDiscardResult', 'request.git.discard.result', []],
    ['DeviceListResult', 'request.device.list.result', []],
    ['DeviceInfo', 'request.device.list.result', ['properties', 'devices', 'items']],
    ['DevicePlatform', 'request.device.list.result', ['properties', 'devices', 'items', 'properties', 'platform']],
    ['DeviceKind', 'request.device.list.result', ['properties', 'devices', 'items', 'properties', 'kind']],
    ['DeviceState', 'request.device.list.result', ['properties', 'devices', 'items', 'properties', 'state']],
    ['DeviceCapabilities', 'request.device.list.result', ['properties', 'devices', 'items', 'properties', 'capabilities']],
    ['DeviceUnavailable', 'request.device.list.result', ['properties', 'unavailable', 'items']],
    ['DeviceOpenResult', 'request.device.open.result', []],
    ['DeviceDetail', 'request.device.detail.result', []],
    ['DeviceSettings', 'request.device.detail.result', ['properties', 'settings']],
    ['DeviceCaptureResult', 'request.device.capture.result', []],
    ['DeviceClipboardResult', 'request.device.clipboard.result', []],
    ['DeviceFrameEvent', 'event.device.frame', []],
    ['ChatListResult', 'request.chat.list.result', []],
    ['ChatStatusEvent', 'event.chat.status', []],
    ['SessionListResult', 'request.session.list.result', []],
    ['SessionInfo', 'request.session.list.result', ['properties', 'sessions', 'items']],
    ['SessionAttachResult', 'request.session.attach.result', []],
    ['SessionOutputEvent', 'event.session.output', []],
    ['SessionResyncEvent', 'event.session.resync', []],
    ['SessionSizeEvent', 'event.session.size', []],
    ['SessionExitEvent', 'event.session.exit', []],
    ['PushAttentionResult', 'request.push.attention.result', []],
    ['PushAttentionEntry', 'event.push.attention', []],
    ['UsageSummary', 'request.usage.summary.result', []],
    ['UsageResolution', 'request.usage.summary.result', ['properties', 'resolution']],
    ['UsageBucket', 'request.usage.summary.result', ['properties', 'buckets', 'items']],
    ['UsageTotals', 'request.usage.summary.result', ['properties', 'buckets', 'items', 'properties', 'totals']],
    ['UsageModel', 'request.usage.summary.result', ['properties', 'models', 'items']],
    ['UsagePriceBasis', 'request.usage.summary.result', ['properties', 'models', 'items', 'properties', 'priceBasis']],
    ['UsageProject', 'request.usage.summary.result', ['properties', 'projects', 'items']],
    ['UsageProjectProvider', 'request.usage.summary.result', ['properties', 'projects', 'items', 'properties', 'byProvider', 'additionalProperties']],
    ['UsageScan', 'request.usage.summary.result', ['properties', 'scan']],
    ['UsagePricing', 'request.usage.summary.result', ['properties', 'pricing']],
    ['UsageRate', 'request.usage.summary.result', ['properties', 'rate', 'anyOf', 0]],
    ['UsageLimits', 'request.usage.limits.result', []],
    ['UsageLimitsProvider', 'request.usage.limits.result', ['properties', 'providers', 'items']],
    ['UsageLimitsAccount', 'request.usage.limits.result', ['properties', 'providers', 'items', 'properties', 'account']],
    ['UsageLimitsWindow', 'request.usage.limits.result', ['properties', 'providers', 'items', 'properties', 'windows', 'items']],
    ['UsageLimitsWindowKind', 'request.usage.limits.result', ['properties', 'providers', 'items', 'properties', 'windows', 'items', 'properties', 'kind']],
    ['UsageLimitsUnavailable', 'request.usage.limits.result', ['properties', 'providers', 'items', 'properties', 'unavailable', 'anyOf', 0]],
    ['AccountsSnapshot', 'request.accounts.list.result', []],
    ['AccountConfig', 'request.accounts.list.result', ['properties', 'accounts', 'additionalProperties']],
    ['AccountStatus', 'request.accounts.list.result', ['properties', 'statuses', 'items']],
    ['AccountState', 'request.accounts.list.result', ['properties', 'statuses', 'items', 'properties', 'state']],
    // `provider.detect` and `provider.changed` carry the same list, so they decode into these types too.
    ['ProviderListResult', 'request.provider.list.result', []],
    ['ProviderInfo', 'request.provider.list.result', ['properties', 'providers', 'items']],
    ['ProviderModel', 'request.provider.list.result', ['properties', 'providers', 'items', 'properties', 'models', 'items']],
    [
        'ProviderModelOption',
        'request.provider.list.result',
        ['properties', 'providers', 'items', 'properties', 'models', 'items', 'properties', 'options', 'items']
    ],
    [
        'ProviderOptionChoice',
        'request.provider.list.result',
        ['properties', 'providers', 'items', 'properties', 'models', 'items', 'properties', 'options', 'items', 'oneOf', 0, 'properties', 'choices', 'items']
    ],
    ['ProviderCapabilities', 'request.provider.list.result', ['properties', 'providers', 'items', 'properties', 'capabilities']],
    ['ProviderDiffs', 'request.provider.list.result', ['properties', 'providers', 'items', 'properties', 'capabilities', 'properties', 'diffs']],
    ['ProviderCompaction', 'request.provider.list.result', ['properties', 'providers', 'items', 'properties', 'capabilities', 'properties', 'compaction']],
    ['ProviderGoals', 'request.provider.list.result', ['properties', 'providers', 'items', 'properties', 'capabilities', 'properties', 'goals']],
    ['ProviderInstall', 'request.provider.list.result', ['properties', 'providers', 'items', 'properties', 'install']],
    ['VoiceKeyStatus', 'request.voice.keyStatus.result', []],
    ['VoicePreferencesState', 'request.voice.preferences.result', []],
    ['VoiceMachinePreferences', 'request.voice.preferences.result', ['properties', 'preferences', 'anyOf', 0]],
    ['VoiceStartResult', 'request.voice.start.result', []],
    ['VoiceConfirmResult', 'request.voice.confirm.result', []],
    ['VoiceStatusEvent', 'event.voice.status', []],
    ['VoicePhase', 'event.voice.status', ['properties', 'phase']],
    ['VoiceError', 'event.voice.status', ['properties', 'error']],
    ['VoiceProject', 'event.voice.status', ['properties', 'project', 'anyOf', 0]],
    ['VoiceActivityEvent', 'event.voice.activity', []],
    ['VoiceActivityEntry', 'event.voice.activity', ['properties', 'entry']],
    ['VoiceActivityKind', 'event.voice.activity', ['properties', 'entry', 'properties', 'kind']],
    ['VoiceActivityStatus', 'event.voice.activity', ['properties', 'entry', 'properties', 'status']],
    ['VoiceActivityConfirmation', 'event.voice.activity', ['properties', 'entry', 'properties', 'confirmation']],
    // The requests a delegated chat waits on are read one by one like the thread's items, so one this app cannot read does not blank the page.
    ['ChatSubagentPage', 'request.chat.subagent.result', [], ['pending']],
    ['ChatSubagentHistory', 'request.chat.subagent.result', ['properties', 'history']],
    ['ChatSubagentContext', 'request.chat.subagent.result', ['properties', 'context']],
    ['ChatSubagentSource', 'request.chat.subagent.result', ['properties', 'source']],
    ['ChatSubagentChangedEvent', 'event.chat.subagentChanged', []],
    ['SkillsListResult', 'request.skills.list.result', []],
    ['SkillInfo', 'request.skills.list.result', ['properties', 'skills', 'items']],
    ['ProjectListResult', 'request.project.list.result', []],
    ['ProjectSidebarResult', 'request.project.sidebar.result', []],
    ['ProjectSidebarEntry', 'request.project.sidebar.result', ['properties', 'projects', 'items']],
    ['ProjectSidebarView', 'request.project.sidebar.result', ['properties', 'projects', 'items', 'properties', 'views', 'anyOf', 0, 'items']],
    [
        'ProjectSidebarNode',
        'request.project.sidebar.result',
        ['properties', 'projects', 'items', 'properties', 'views', 'anyOf', 0, 'items', 'properties', 'nodes', 'items']
    ],
    ['ProjectSummaryEvent', 'event.project.summary', []],
    // `project.setIdentity` and `project.setIcon` answer with the row the project lists keep.
    ['ProjectSummaryResult', 'request.project.setIdentity.result', []],
    ['ProjectNewChatResult', 'request.project.newChat.result', []],
    ['ProjectIcon', 'event.project.summary', ['properties', 'summary', 'properties', 'icon']],
    // The document stays JSON to merge and save, so a node or view this app has no word for survives a save. The
    // summary is only ever read, so it has its types.
    ['ProjectOpenResult', 'request.project.open.result', [], ['document', 'local']],
    ['ProjectChangedEvent', 'event.project.changed', [], ['document']],
    ['ProjectSaveResult', 'request.project.save.result', []],
    ['ProjectShowViewEvent', 'event.project.showView', []],
    ['ProjectProposals', 'event.chat.proposals', []],
    ['ProjectProposal', 'event.chat.proposals', ['properties', 'proposals', 'items']],
    // The cards are read one by one, so a card for a change this app cannot name stays out alone.
    ['TunnelProposals', 'event.tunnel.proposals', [], ['proposals']],
    ['TunnelProposal', 'event.tunnel.proposals', ['properties', 'proposals', 'items']],
    ['TunnelRowKind', 'event.tunnel.proposals', ['properties', 'proposals', 'items', 'properties', 'kind']],
    ['TunnelOrigin', 'event.tunnel.proposals', ['properties', 'proposals', 'items', 'properties', 'origin']],
    // The same way, so a card of a strategy this app cannot name stays out alone.
    ['MergeProposals', 'event.git.mergeProposals', [], ['proposals']],
    ['MergeProposal', 'event.git.mergeProposals', ['properties', 'proposals', 'items']],
    ['MergeHook', 'event.git.mergeProposals', ['properties', 'proposals', 'items', 'properties', 'hooks', 'items']],
    // The cards are read one by one, so a card of a newer machine this app cannot read stays out alone.
    ['SecretRequests', 'event.secret.requests', [], ['requests']],
    ['SecretRequest', 'event.secret.requests', ['properties', 'requests', 'items']],
    ['SecretField', 'event.secret.requests', ['properties', 'requests', 'items', 'properties', 'fields', 'items']],
    // The cards are read one by one, so a card of a newer machine this app cannot read stays out alone.
    ['ComputerApprovals', 'event.computer.approvals', [], ['approvals']],
    ['ComputerApproval', 'event.computer.approvals', ['properties', 'approvals', 'items']],
    ['ComputerUseStatus', 'event.computer.status', []],
    ['ComputerFrame', 'request.computer.frame.result', []],
    // Sessions, pages and cards are read one by one, and a page in a state this app cannot name still counts as one at work.
    ['BrowserRunStatus', 'event.browserRun.status', [], ['sessions', 'approvals']],
    ['BrowserRunSession', 'event.browserRun.status', ['properties', 'sessions', 'items'], ['pages']],
    ['BrowserRunPage', 'event.browserRun.status', ['properties', 'sessions', 'items', 'properties', 'pages', 'items'], ['state']],
    ['BrowserRunApproval', 'event.browserRun.status', ['properties', 'approvals', 'items']],
    // The views are read one by one, so a view this app cannot read does not blank the list.
    ['StoredDocument', 'request.project.open.result', ['properties', 'document'], ['views']],
    ['StoredView', 'request.project.open.result', ['properties', 'document', 'properties', 'views', 'items']],
    ['StoredNode', 'request.project.open.result', ['properties', 'document', 'properties', 'views', 'items', 'oneOf', 0, 'properties', 'nodes', 'items']]
];
const typed = typedRoots.map(([name, source, path, keep]) => {
    const schema = path.reduce((node: any, key) => node?.[key], typedSource(source));
    if (!schema) {
        throw new Error(`No schema at ${source} ${path.join('.')}`);
    }
    for (const key of keep ?? []) {
        schema.properties[key] = {};
    }
    names.set(canonical(schema), name);
    return [name, schema] as const;
});
function typedMembers(union: string, tag: string): Map<string, Schema> {
    const schema = typed.find(([name]) => name === union)![1];
    return new Map((schema.oneOf ?? schema.anyOf).map((member: Schema) => [member.properties[tag].const, member]));
}
for (const [union, tag, suffix] of [
    ['ChatItem', 'kind', 'Item'],
    ['ChatEvent', 'type', 'Event']
] as const) {
    for (const [value, member] of typedMembers(union, tag)) {
        names.set(canonical(member), `Chat${pascal(value)}${suffix}`);
    }
}
for (const [value, member] of typedMembers('StoredView', 'kind')) {
    names.set(canonical(member), `Stored${pascal(value)}View`);
}
for (const [value, member] of typedMembers('FsReadResult', 'kind')) {
    names.set(canonical(member), `Fs${pascal(value)}Read`);
}
for (const [value, member] of typedMembers('Routine', 'kind')) {
    names.set(canonical(member), `${pascal(value)}Routine`);
}
for (const [value, member] of typedMembers('RoutineSchedule', 'kind')) {
    names.set(canonical(member), `Routine${pascal(value)}Schedule`);
}
// Named once, so an assistant message and a delta share the shapes of an intelligent UI reply.
const assistant = typedMembers('ChatItem', 'kind').get('assistant')!.properties;
names.set(canonical(assistant.ui.items), 'ChatUiBlock');
names.set(canonical(assistant.uiQueries), 'ChatUiQueryState');
names.set(canonical(assistant.uiAnswers.additionalProperties), 'ChatUiAnswer');
// What `endpoint.info` and `endpoint.changed` share is declared once, under a name that does not say which of them.
const endpointInfo = typed.find(([name]) => name === 'EndpointInfo')![1].properties;
names.set(canonical(endpointInfo.icon.anyOf[0]), 'MachineIcon');
names.set(canonical(endpointInfo.nameSource), 'EndpointNameSource');
names.set(canonical(endpointInfo.broker), 'EndpointBroker');
names.set(canonical(endpointInfo.terminalShell), 'EndpointTerminalShell');
names.set(canonical(endpointInfo.nodeSizes.additionalProperties), 'EndpointNodeSize');
names.set(canonical(endpointInfo.agentIntegrations), 'EndpointAgentIntegrations');
names.set(canonical(typed.find(([name]) => name === 'ProcessSample')![1].properties.scope), 'ProcessScope');
// A launch and a suggestion for one both say where an import read it from.
names.set(canonical(typed.find(([name]) => name === 'LaunchConfig')![1].properties.origin), 'LaunchOrigin');
for (const [value, member] of typedMembers('ProviderModelOption', 'type')) {
    names.set(canonical(member), `Provider${pascal(value)}Option`);
}
for (const [value, member] of typedMembers('ProjectIcon', 'kind')) {
    if (value !== 'lucide') {
        names.set(canonical(member), `Project${pascal(value)}Icon`);
    }
}
// A step holds its own sub-steps, and the section's items are the same union without a section.
const storedStep = typed.find(([name]) => name === 'StoredPlanStep')![1];
refNames.set(storedStep.properties.steps.items['x-ref'], 'StoredPlanStep');
names.set(canonical(typed.find(([name]) => name === 'StoredPlanSection')![1].properties.items.items), 'StoredPlanSectionItem');
validatingStructs = false;
for (const [name, schema] of typed) {
    const type = typeOf(schema, name);
    if (type !== name) {
        declarations.set(name, `public typealias ${name} = ${type}`);
    }
}
function tableSource(name: string, entries: string[], methods: string): string {
    return `public enum ${name}: String, CaseIterable, Sendable {\n${entries.map((entry) => `    case ${identifier(entry)} = ${JSON.stringify(entry)}`).join('\n')}\n\n${methods}\n}`;
}
const apiSource = [
    tableSource(
        'WireRequest',
        requestNames,
        `    public func validatePayload(_ value: JSONValue) throws -> JSONValue { try WireSchema.validate("request.\\(rawValue).payload", value) }\n    public func validateResult(_ value: JSONValue) throws -> JSONValue { try WireSchema.validate("request.\\(rawValue).result", value) }`
    ),
    tableSource(
        'WireEvent',
        eventNames,
        `    public func validatePayload(_ value: JSONValue) throws -> JSONValue { try WireSchema.validate("event.\\(rawValue)", value) }`
    )
].join('\n\n');
/*
 * The markers of `plan read` and Copy as Markdown. `PLAN_STATE_MARKERS` is keyed on every state, so a
 * new one fails the TypeScript build here before it can reach a Swift switch without a marker.
 */
const planMarkerSource = `public extension PlanStepState {
    /// The marker of this state, as \`PLAN_STATE_MARKERS\` in \`@adecore/plan\` writes it.
    var marker: String {
        switch self {
${plan.PlanStepStateSchema.options.map((state) => `        case .${camel(state)}: ${JSON.stringify(PLAN_STATE_MARKERS[state])}`).join('\n')}
        }
    }
}`;
/*
 * The paint of each node accent, in the order the desktop lists them. The names come from `NODE_ACCENT_NAMES`, the
 * color from `NODE_ACCENT_COLORS`, so a color changed in TypeScript reaches the app with the next generation.
 */
const nodeAccentSource = `public enum NodeAccentPaint {
    /// The accents in the order the desktop lists them, \`NODE_ACCENT_NAMES\` in \`packages/contracts\`.
    public static let names: [String] = [${NODE_ACCENT_NAMES.map((name) => JSON.stringify(name)).join(', ')}]

    /// Each accent as 0xRRGGBB, \`NODE_ACCENT_COLORS\` in \`packages/contracts\`.
    public static let colors: [String: UInt32] = [
${NODE_ACCENT_NAMES.map((name) => `        ${JSON.stringify(name)}: 0x${NODE_ACCENT_COLORS[name].slice(1)}`).join(',\n')},
    ]
}`;
// The app never reads the words of an open vocabulary here, and they would repeat every icon name at each place that takes one.
function schemasSource(isIncluded: (name: string) => boolean): string {
    const included = Object.fromEntries(Object.entries(schemas).filter(([name]) => isIncluded(name)));

    return `${JSON.stringify(included, (key, value) => (key === 'x-open-enum' ? true : value), 2)}\n`;
}
/*
 * The notification extension opens every push, in a process iOS gives little memory. The schemas of `push.ts` sit in a
 * file of their own and nowhere else, so the extension never reads the rest.
 */
const isPushSchema = (name: string): boolean => name in push;
for (const name of Object.keys(schemas).filter(isPushSchema)) {
    const type = name.replace(/Schema$/, '');
    const validated = [...(declarations.get(type) ?? '').matchAll(/WireSchema\.validate\("([^"]+)"/g)].map(([, schema]) => schema!);
    const outside = validated.find((schema) => !isPushSchema(schema));
    if (outside) {
        throw new Error(`${type} decodes against ${outside}, which would have the notification extension read schemas.json`);
    }
}
const root = resolve(import.meta.dir, '../../../apps/ios/Packages/RuimtePulsar');
const outputs = new Map<string, string>([
    [
        'Sources/RuimtePulsar/Generated/DaemonAPI.swift',
        `// Generated by packages/contracts/scripts/generate-swift.ts; edit the TypeScript schemas.\n${apiSource}\n`
    ],
    [
        'Sources/RuimtePulsar/Generated/Models.swift',
        `// Generated by packages/contracts/scripts/generate-swift.ts; edit the TypeScript schemas.\nimport Foundation\n\npublic enum WireConstants {\n${constantSource}\n}\n\n${[...declarations.values()].join('\n\n')}\n\n${planMarkerSource}\n`
    ],
    [
        'Sources/RuimtePulsar/Generated/NodeAccents.swift',
        `// Generated by packages/contracts/scripts/generate-swift.ts; edit the TypeScript schemas.\n${nodeAccentSource}\n`
    ],
    ['Sources/RuimtePulsar/Generated/push-schemas.json', schemasSource(isPushSchema)],
    ['Sources/RuimtePulsar/Generated/schemas.json', schemasSource((name) => !isPushSchema(name))]
]);
const key = 'A'.repeat(43);
const nonce = 'n'.repeat(24);
const statement = { machineId: 'machine-1', clientPublicKey: key, nonce, issuedAt: 1000, expiresAt: 121000, signature: 'S'.repeat(86) };
const offer = {
    connectionId: 'attempt_1',
    signal: { kind: 'offer' as const, sdp: 'v=0\r\na=fingerprint:sha-256 aa:BB\r\n', access: { statement, label: 'Bás 📱 漢字 / "ruimte"\n' } }
};
const answerSdp = 'a=fingerprint:SHA-256 cc:dd\r\na=fingerprint:sha-256 CC:DD\r\n';
const channelBindingFixture = direct.channelBinding(offer.signal.sdp, answerSdp);
const signatureFixtures = [
    {
        kind: 'sessionKey',
        args: ['Unicode 📱 / \b\f\n\r\t\u0000\u2028\u2029', key],
        expected: signing.sessionKeyMessage('Unicode 📱 / \b\f\n\r\t\u0000\u2028\u2029', key)
    },
    { kind: 'sessionKey', args: [key, key], expected: signing.sessionKeyMessage(key, key) },
    { kind: 'sessionRefresh', args: [key, 1789488000123], expected: signing.sessionRefreshMessage(key, 1789488000123) },
    { kind: 'accessRequest', args: ['machine-1', key, nonce], expected: signing.accessRequestMessage('machine-1', key, nonce) },
    { kind: 'brokerHello', args: ['broker.ruimte.app', 'client', key, nonce], expected: signing.brokerHelloMessage('broker.ruimte.app', 'client', key, nonce) },
    { kind: 'signal', args: [key, key, offer], expected: signing.signalMessage(key, key, offer) },
    {
        kind: 'signal',
        args: [key, key, { connectionId: 'attempt_2', signal: { kind: 'candidate', candidate: '', sdpMid: null, sdpMLineIndex: null } }],
        expected: signing.signalMessage(key, key, {
            connectionId: 'attempt_2',
            signal: { kind: 'candidate', candidate: '', sdpMid: null, sdpMLineIndex: null }
        })
    },
    {
        kind: 'machineRegistration',
        args: ['account-1', 'machine-1', key, 'Mac', 1000],
        expected: signing.machineRegistrationMessage('account-1', 'machine-1', key, 'Mac', 1000)
    },
    { kind: 'accessStatement', args: ['machine-1', key, nonce, 1000, 121000], expected: signing.accessStatementMessage('machine-1', key, nonce, 1000, 121000) },
    {
        kind: 'accessStatementV2',
        args: ['machine-1', key, 'account-1', key, nonce, 1000, 121000],
        expected: signing.accessStatementV2Message('machine-1', key, 'account-1', key, nonce, 1000, 121000)
    },
    { kind: 'deviceLinkStart', args: ['machine-1', key, 'Mac', 1000], expected: signing.deviceLinkStartMessage('machine-1', key, 'Mac', 1000) },
    { kind: 'lanDoor', args: [nonce, 'machine-1', key], expected: signing.lanDoorMessage(nonce, 'machine-1', key) },
    {
        kind: 'peerAccessRequest',
        args: ['machine-1', key, 'machine-2', nonce],
        expected: signing.peerAccessRequestMessage('machine-1', key, 'machine-2', nonce)
    },
    {
        kind: 'peerStatement',
        args: ['machine-1', key, 'account-1', key, 'machine-2', key, nonce, 1000, 121000],
        expected: signing.peerStatementMessage('machine-1', key, 'account-1', key, 'machine-2', key, nonce, 1000, 121000)
    },
    { kind: 'extensionStore', args: ['{"extensions":[]}'], expected: signing.extensionStoreMessage('{"extensions":[]}') },
    {
        kind: 'daemonChannel',
        args: ['machine-1', 'challenge', channelBindingFixture],
        expected: signing.daemonChannelMessage('machine-1', 'challenge', channelBindingFixture)
    },
    {
        kind: 'clientChannel',
        args: ['machine-1', 'challenge', key, channelBindingFixture],
        expected: signing.clientChannelMessage('machine-1', 'challenge', key, channelBindingFixture)
    },
    {
        kind: 'localChannel',
        args: ['machine-1', 'challenge', channelBindingFixture],
        expected: signing.localSecretChannelMessage('machine-1', 'challenge', channelBindingFixture)
    },
    { kind: 'machineProof', args: [4210, nonce], expected: signing.machineProofMessage(4210, nonce) }
];
const framingFixtures = ['hello', 'A'.repeat(15999) + '📱' + '終', 'e\u0301'.repeat(9000), ''].map((input) => ({ input, pieces: direct.splitFrame(input) }));
const validationInputs: { schema: string; input: unknown }[] = [
    {
        schema: 'request.endpoint.info.result',
        input: { id: 'machine-1', label: 'Mac', platform: 'darwin', version: '1.0', protocol: PROTOCOL_VERSION, reachability: 'public', authenticated: true }
    },
    { schema: 'request.endpoint.info.result', input: { id: 'machine-1' } },
    { schema: 'AccountSchema', input: { id: 'account', provider: 'github', login: null } },
    { schema: 'AccountSchema', input: { id: 'account', provider: 'github' } },
    { schema: 'ServerHelloResultSchema', input: { version: '1', platform: 'darwin', home: '/Users/bas' } },
    { schema: 'ServerHelloResultSchema', input: { version: '1', platform: 'darwin', home: '/Users/bas', model: null } },
    { schema: 'SignalEnvelopeSchema', input: offer },
    { schema: 'AccessStatementSchema', input: { ...statement, expiresAt: 121001 } },
    { schema: 'RegisterMachinePayloadSchema', input: { id: 'machine-1', name: 'Mac', icon: null, publicKey: key, issuedAt: 0, signature: 'S'.repeat(86) } },
    {
        schema: 'RegisterMachinePayloadSchema',
        input: { id: 'machine-1', name: 'Mac', icon: null, brokerUrl: null, publicKey: key, issuedAt: 0, signature: 'S'.repeat(86) }
    }
];
// A stored node, text, layout and view keep a key this version does not know, so an iPhone save writes it back.
const keptFieldsContent = {
    name: 'Kept',
    color: '',
    views: [
        {
            id: 'v',
            kind: 'canvas',
            name: 'Canvas',
            futureView: { nested: [null, 42] },
            nodes: [
                { id: 'file', kind: 'file', title: 'File', x: 0, y: 0, w: 320, h: 200, path: 'a.ts', location: { line: 3 } },
                { id: 'chat', kind: 'chat', title: 'Chat', x: 340, y: 0, w: 320, h: 200, machine: 'B' }
            ],
            texts: [{ id: 't', x: 0, y: 240, text: 'Note', size: 16, futureStyle: 'wavy' }],
            edges: [],
            layouts: [
                {
                    name: 'Layout',
                    futureLayout: true,
                    nodes: { file: { x: 0, y: 0, w: 320, h: 200, futureRect: 1 } },
                    texts: { t: { x: 0, y: 240, futureRect: 2 } }
                }
            ]
        },
        { id: 'chat-view', kind: 'chat', name: 'Chat', futureView: 1, node: { futureFlag: true } },
        { id: 'sep', kind: 'separator', futureView: 2 }
    ]
};
validationInputs.push(
    {
        schema: 'request.project.save.payload',
        input: {
            projectId: 'p',
            baseRev: 0,
            content: { name: 'Future', color: '', views: [{ id: 'v', kind: 'future-view', extension: { nested: [null, 42] } }] }
        }
    },
    {
        schema: 'request.project.save.payload',
        input: {
            projectId: 'p',
            baseRev: 0,
            content: {
                name: 'Future',
                color: '',
                views: [
                    {
                        id: 'v',
                        kind: 'canvas',
                        name: 'Canvas',
                        nodes: [{ id: 'n', kind: 'future-node', extension: { nested: [null, 42] } }],
                        texts: [],
                        edges: []
                    }
                ]
            }
        }
    },
    { schema: 'request.project.save.payload', input: { projectId: 'p', baseRev: 3, content: keptFieldsContent } },
    { schema: 'event.project.changed', input: { projectId: 'p', document: { ...keptFieldsContent, version: 3, rev: 4 } } },
    { schema: 'request.chat.send.payload', input: { chatId: 'c', text: '' } },
    { schema: 'request.chat.send.payload', input: { chatId: 'c', text: 'Hello' } }
);
// A plan's steps are recursive, so these reach a sub-step through a `$ref`.
for (const state of ['done', 'finished']) {
    validationInputs.push({
        schema: 'event.plan.changed',
        input: {
            chatId: 'c',
            plan: {
                id: 'plan-1',
                rev: 2,
                createdAt: '2026-09-16T13:40:00Z',
                meta: { title: 'Plan', kind: 'test', checks: 'person' },
                items: [
                    {
                        type: 'section',
                        id: 'split',
                        title: 'Split',
                        items: [
                            { type: 'text', id: 'prep', title: 'Before you start' },
                            {
                                type: 'step',
                                id: 'grid',
                                title: 'Grid',
                                future: true,
                                steps: [{ type: 'step', id: 'zone', title: 'Zone', steps: [{ type: 'step', id: 'edge', title: 'Edge', state, by: 'person' }] }]
                            }
                        ]
                    },
                    { type: 'step', id: 'pixels', title: 'Pixels', checks: 'agent', unlocked: true }
                ]
            }
        }
    });
}

for (const payload of [
    { sessionId: 's' },
    { sessionId: 's', follow: true },
    { sessionId: 's', cols: 80 },
    { sessionId: 's', cols: 80, rows: 24 },
    { sessionId: 's', follow: true, cols: 80 }
]) {
    validationInputs.push({ schema: 'request.session.attach.payload', input: payload });
}
for (const pos of [[1, 2], [1], [1, 2, 3], [1, 'two']]) {
    validationInputs.push({
        schema: 'request.diagram.save.payload',
        input: {
            projectId: 'p',
            viewId: 'v',
            baseRev: 0,
            content: { meta: { title: '', direction: 'right' }, nodes: [{ id: 'n', label: 'Node', pos }], groups: [], edges: [] }
        }
    });
}
for (const points of [[[1, 2]], [[1, 2, 0.5]], [[1, 2, 0.5, 1]], [[1, 'two']]]) {
    validationInputs.push({
        schema: 'request.drawing.save.payload',
        input: {
            projectId: 'p',
            viewId: 'v',
            baseRev: 0,
            content: { elements: [{ id: 'e', kind: 'freehand', x: 0, y: 0, w: 1, h: 1, stroke: 'ink', strokeWidth: 1, seed: 0, points }] }
        }
    });
}
validationInputs.push({
    schema: 'request.project.save-local.payload',
    input: {
        projectId: 'p',
        local: {
            activeViewId: null,
            views: { canvas: { camera: { x: 1, y: 2, zoom: 1 }, focusedNodeId: null } },
            panels: { favicons: { n: 'data:image/png;base64,AQ==' } }
        }
    }
});
// The typed hot paths decode these in Swift: every chat item kind and event type once.
const chatInfoFixture = {
    chatId: 'chat-1',
    provider: 'claude',
    cwd: '/work',
    agentSessionId: null,
    model: null,
    selection: { model: 'opus', options: { effort: 'high', thinking: true } },
    runtimeMode: 'auto',
    status: 'needs-you',
    running: true,
    activeTurnId: 'turn-1',
    slashCommands: ['compact'],
    usage: { contextTokens: 1200, contextWindow: null, costUsd: 0.25, turns: 1 },
    createdAt: 1000
};
const turnBase = { createdAt: 1000, turnId: 'turn-1' };
const chatItemsFixture = [
    { ...turnBase, id: 'turn-1', kind: 'turn', state: 'running', endedAt: null, costUsd: 0 },
    { ...turnBase, id: 'user-1', kind: 'user', text: 'Hello 📱', mentions: ['src/app.ts'] },
    { ...turnBase, id: 'thinking-1', kind: 'thinking', text: 'Hm', streaming: false, endedAt: 1001 },
    { ...turnBase, id: 'assistant-1', kind: 'assistant', text: 'Hi', streaming: true, parentToolUseId: null },
    {
        ...turnBase,
        id: 'tool-1',
        kind: 'tool',
        toolUseId: 'use-1',
        name: 'Bash',
        input: { command: 'ls', nested: [1, null] },
        output: null,
        state: 'running',
        parentToolUseId: null
    },
    {
        ...turnBase,
        id: 'subagent-1',
        kind: 'subagent',
        toolUseId: 'use-2',
        description: 'Explore',
        subagentType: null,
        prompt: null,
        background: false,
        status: 'running',
        startedAt: 1000,
        finishedAt: null,
        summary: null,
        result: null,
        usage: null,
        lastTool: null,
        itemsTruncated: false
    },
    {
        ...turnBase,
        id: 'approval-1',
        kind: 'approval',
        requestId: 'request-1',
        toolUseId: null,
        toolName: 'Write',
        input: null,
        description: null,
        canAllowAlways: true,
        decision: 'pending'
    },
    {
        ...turnBase,
        id: 'question-1',
        kind: 'question',
        requestId: 'request-2',
        questions: [{ id: 'q', header: 'Pick', question: 'Which?', choices: [{ label: 'A', description: '' }], multiSelect: false }],
        answers: null,
        state: 'pending'
    },
    { ...turnBase, id: 'note-1', kind: 'note', level: 'warning', text: 'Careful' },
    { ...turnBase, turnId: null, id: 'compaction-1', kind: 'compaction', preTokens: 90000 }
];
validationInputs.push(
    {
        schema: 'request.chat.attach.result',
        input: { info: chatInfoFixture, items: chatItemsFixture, history: { start: 0, cursor: 'c1' }, pending: [], seq: 12 }
    },
    {
        schema: 'request.chat.attach.result',
        input: {
            info: chatInfoFixture,
            items: [],
            seq: 14,
            events: [
                { type: 'item', item: chatItemsFixture[3], historyIndex: 4 },
                { type: 'delta', itemId: 'assistant-1', text: ' there' },
                { type: 'info', info: { ...chatInfoFixture, activeTurnId: null } },
                { type: 'reset', info: chatInfoFixture, items: [] }
            ]
        }
    },
    { schema: 'event.chat.event', input: { chatId: 'chat-1', event: { type: 'delta', itemId: 'tool-1', text: 'out' }, seq: 15 } },
    {
        schema: 'event.session.status',
        input: {
            sessionId: 'session-1',
            agent: {
                kind: 'codex',
                agentSessionId: 'agent-1',
                transcriptPath: null,
                status: 'needs-you',
                requests: [{ id: 'r', source: 'hook', kind: 'approval', toolName: 'Bash', title: null, text: 'ls', createdAt: 1000 }],
                live: true,
                updatedAt: 1000
            }
        }
    },
    { schema: 'event.session.status', input: { sessionId: 'session-1', agent: null } },
    {
        schema: 'event.git.status',
        input: {
            cwd: '/work',
            status: {
                repo: true,
                operation: 'merge',
                root: '/work',
                branch: 'main',
                detached: false,
                upstream: 'origin/main',
                ahead: 2,
                behind: 0,
                base: null,
                mergeBase: null,
                files: [{ path: 'b.ts', oldPath: 'a.ts', state: 'staged', status: 'R', added: 3, deleted: 1, binary: false }],
                truncated: false,
                live: true
            }
        }
    },
    {
        schema: 'event.project.summary',
        input: {
            summary: {
                projectId: 'project-1',
                name: 'Ruimte',
                color: 'blue',
                folder: '/work',
                lastOpenedAt: 1000,
                closedAt: null,
                available: true,
                icon: { kind: 'lucide', value: 'box' },
                nameSource: 'folder'
            }
        }
    }
);
const validations = validationInputs.map((entry) => {
    const parsed = roots[entry.schema]!.safeParse(entry.input);
    return { ...entry, valid: parsed.success, ...(parsed.success ? { output: parsed.data } : {}) };
});
/*
 * What a newer machine may send that zod here refuses and the app degrades: each member of an open union it cannot
 * read keeps its place, marked, and an element of a lossy list it cannot place is left out. `output` is zod's answer
 * for the readable rest with the marked members put back.
 */
const futureItems = [
    { ...turnBase, id: 'future-1', kind: 'future-kind', shape: { nested: [1] } },
    { ...chatItemsFixture[4], id: 'tool-2', state: 'paused' },
    { ...chatItemsFixture[6], id: 'approval-2', allowAlways: { label: 'Always' } },
    { ...chatItemsFixture[6], id: 'approval-3', decision: 'escalated' },
    { ...chatItemsFixture[7], id: 'question-2', state: 'delegated' }
];

function marked(value: object) {
    return { ...value, [UNKNOWN_MARK]: true };
}

const attachBase = { info: chatInfoFixture, history: { start: 0, cursor: 'c1' }, pending: [], seq: 12 };
const readableAttach = roots['request.chat.attach.result']!.parse({ ...attachBase, items: chatItemsFixture }) as { items: unknown[] };
const futureEvent = { type: 'future-event', itemId: 'assistant-1' };
const placeless = { createdAt: 1000, turnId: null, kind: 'future-kind' };
const chatInfoWithoutCwd = Object.fromEntries(Object.entries(chatInfoFixture).filter(([key]) => key !== 'cwd'));
const subagentBase = { history: { cursor: null }, source: 'claude-transcript', live: false, items: [] };

// zod's answer for a known goal state, with the newer word the app keeps in its place.
function withGoalStatus(parsed: unknown) {
    const event = parsed as { info: { goal: object } };

    return { ...event, info: { ...event.info, goal: { ...event.info.goal, status: 'future-status' } } };
}

const readableSubagent = roots['request.chat.subagent.result']!.parse({ ...subagentBase, pending: [chatItemsFixture[6]] }) as { pending: unknown[] };
const taskFixture = {
    id: 'task-1',
    projectId: 'project-1',
    parentId: 'chat-1',
    childId: 'chat-2',
    title: 'Check the build',
    prompt: 'Run it',
    status: 'open',
    result: null,
    createdAt: 1000,
    settledAt: null,
    wake: 'none'
};

// zod's answer for a known task state, with the newer word the app keeps in its place.
function withTaskStatus(parsed: unknown) {
    const result = parsed as { tasks: object[] };

    return { tasks: [result.tasks[0], { ...result.tasks[1], status: 'future-status' }] };
}

const toolFixture = chatItemsFixture[4]!;
const subagentFixture = chatItemsFixture[5]!;

function visualFixture(id: string, layout: string) {
    return { id, title: 'Chart', at: 1000, maxHeight: 400, layout, size: 10 };
}

const requestFixture = { id: 'r', source: 'hook', kind: 'approval', toolName: 'Bash', title: null, text: 'ls', createdAt: 1000 };

function sessionFixture(requests: object[]) {
    return {
        sessionId: 'session-1',
        cwd: '/work',
        pid: 42,
        cols: 80,
        rows: 24,
        createdAt: 1000,
        attached: 0,
        exited: false,
        agent: { kind: 'codex', agentSessionId: 'agent-1', transcriptPath: null, status: 'needs-you', requests, live: true, updatedAt: 1000 }
    };
}

// What each language gives up to read the input, in the order a reader meets it; an unknown member is named by its tag.
function member(path: (string | number)[], name: string, tag: string) {
    return { kind: 'unknown-member', path, name, tag };
}

function dropped(path: (string | number)[]) {
    return { kind: 'dropped-element', path };
}

function word(path: (string | number)[], name: string, value: string) {
    return { kind: 'unknown-word', path, name, word: value };
}

const homeCardFixture = {
    id: 'builds',
    column: 'first',
    title: 'All builds pass',
    block: { catalogVersion: 1, complete: true, defaults: {}, diagnostics: [], end: 0, fallback: '', id: 'builds', nodes: [], queries: {}, start: 0 },
    revision: 'r1'
};
const homeDeviceFixture = { id: 'mac-1', name: 'Work Mac', kind: 'desktop', updatedAt: 1000 };

function homeFixture(cards: object[], devices: object[]) {
    return { deviceId: 'mac-1', chat: null, document: { rev: 1, updatedAt: 1000, heading: null, cards }, devices };
}

const tolerated = [
    {
        schema: 'request.chat.attach.result',
        input: { ...attachBase, items: [...chatItemsFixture, ...futureItems, placeless] },
        output: { ...readableAttach, items: [...readableAttach.items, ...futureItems.map(marked)] },
        degraded: [
            ...futureItems.map((item, index) => member(['items', chatItemsFixture.length + index], 'ChatItem', item.kind)),
            dropped(['items', chatItemsFixture.length + futureItems.length])
        ]
    },
    {
        schema: 'request.chat.subagent.result',
        input: { ...subagentBase, pending: [chatItemsFixture[6], futureItems[2], placeless] },
        output: { ...readableSubagent, pending: [...readableSubagent.pending, marked(futureItems[2]!)] },
        degraded: [member(['pending', 1], 'ChatPendingRequest', 'approval'), dropped(['pending', 2])]
    },
    {
        schema: 'request.chat.list.result',
        input: { chats: [chatInfoFixture, { ...chatInfoWithoutCwd, chatId: 'chat-2' }] },
        output: roots['request.chat.list.result']!.parse({ chats: [chatInfoFixture] }),
        degraded: [dropped(['chats', 1])]
    },
    {
        schema: 'request.task.list.result',
        input: { tasks: [taskFixture, { ...taskFixture, id: 'task-2', status: 'future-status' }] },
        output: withTaskStatus(roots['request.task.list.result']!.parse({ tasks: [taskFixture, { ...taskFixture, id: 'task-2' }] })),
        degraded: [word(['tasks', 1, 'status'], 'TaskStatus', 'future-status')]
    },
    {
        schema: 'request.chat.attach.result',
        input: {
            ...attachBase,
            items: chatItemsFixture,
            subagents: [subagentFixture, { ...subagentFixture, id: 'subagent-2', status: 'future-status' }],
            workflows: [{ ...toolFixture, id: 'tool-2', state: 'future-state' }, toolFixture],
            visuals: [visualFixture('chart', 'wide'), visualFixture('next', 'future-layout')]
        },
        output: roots['request.chat.attach.result']!.parse({
            ...attachBase,
            items: chatItemsFixture,
            subagents: [subagentFixture],
            workflows: [toolFixture],
            visuals: [visualFixture('chart', 'wide')]
        }),
        degraded: [dropped(['visuals', 1]), dropped(['subagents', 1]), dropped(['workflows', 0])]
    },
    {
        schema: 'request.session.list.result',
        input: { sessions: [sessionFixture([{ ...requestFixture, id: 'future', kind: 'future-kind' }, requestFixture])] },
        output: roots['request.session.list.result']!.parse({ sessions: [sessionFixture([requestFixture])] }),
        degraded: [dropped(['sessions', 0, 'agent', 'requests', 0])]
    },
    {
        schema: 'event.home.changed',
        input: homeFixture(
            [{ ...homeCardFixture, id: 'next', column: 'third' }, homeCardFixture],
            [homeDeviceFixture, { ...homeDeviceFixture, id: 'next', updatedAt: 'later' }]
        ),
        output: roots['event.home.changed']!.parse(homeFixture([homeCardFixture], [homeDeviceFixture])),
        degraded: [dropped(['document', 'cards', 0]), dropped(['devices', 1])]
    },
    {
        schema: 'event.chat.status',
        input: { chatId: 'chat-1', info: { ...chatInfoFixture, goal: { objective: 'Ship', status: 'future-status' } } },
        output: withGoalStatus(
            roots['event.chat.status']!.parse({ chatId: 'chat-1', info: { ...chatInfoFixture, goal: { objective: 'Ship', status: 'active' } } })
        ),
        degraded: [word(['info', 'goal', 'status'], 'ChatGoalStatus', 'future-status')]
    },
    {
        schema: 'event.chat.event',
        input: { chatId: 'chat-1', seq: 15, event: { type: 'item', item: futureItems[0] } },
        output: { chatId: 'chat-1', seq: 15, event: { type: 'item', item: marked(futureItems[0]!) } },
        degraded: [member(['event', 'item'], 'ChatItem', 'future-kind')]
    },
    {
        schema: 'event.chat.event',
        input: { chatId: 'chat-1', seq: 16, event: futureEvent },
        output: { chatId: 'chat-1', seq: 16, event: marked(futureEvent) },
        degraded: [member(['event'], 'ChatEvent', 'future-event')]
    },
    {
        schema: 'request.design.page.result',
        input: { kind: 'future-failure', name: 'index.html' },
        output: marked({ kind: 'future-failure', name: 'index.html' }),
        degraded: [member([], 'DesignPageResult', 'future-failure')]
    },
    // A held page that does not read is never read as one.
    {
        schema: 'request.design.page.result',
        input: { kind: 'page', pageId: 'held-1', size: 'large' },
        output: marked({ kind: 'page', pageId: 'held-1', size: 'large' }),
        degraded: [member([], 'DesignPageResult', 'page')]
    }
];
for (const entry of tolerated) {
    if (roots[entry.schema]!.safeParse(entry.input).success) {
        throw new Error(`zod reads the tolerated ${entry.schema} fixture, so it no longer shows a degradation`);
    }
}
const seed = Buffer.from('9d61b19deffd5a60ba844af492ec2cc44449c5697b326919703bac031cae7f60', 'hex');
const privateKey = createPrivateKey({ key: Buffer.concat([Buffer.from('302e020100300506032b657004220420', 'hex'), seed]), format: 'der', type: 'pkcs8' });
const publicKey = createPublicKey(privateKey).export({ format: 'der', type: 'spki' }).subarray(-32).toString('base64url');
const crypto = signatureFixtures.map((fixture) => ({
    seed: seed.toString('base64url'),
    publicKey,
    message: fixture.expected,
    signature: sign(null, Buffer.from(fixture.expected), privateKey).toString('base64url')
}));
const pushPrivateBytes = Buffer.alloc(32, 7);
const recipientKey = createPrivateKey({
    key: Buffer.concat([Buffer.from('302e020100300506032b656e04220420', 'hex'), pushPrivateBytes]),
    format: 'der',
    type: 'pkcs8'
});
const ephemeralKey = createPrivateKey({
    key: Buffer.concat([Buffer.from('302e020100300506032b656e04220420', 'hex'), Buffer.alloc(32, 9)]),
    format: 'der',
    type: 'pkcs8'
});
const pushRouting = { machineId: 'machine-1', handle: key, id: 'I'.repeat(43), issuedAt: 1000, expiresAt: 121000, collapseId: 'C'.repeat(43) };
const pushContent = {
    kind: 'approval' as const,
    target: 'chat' as const,
    nodeId: 'node-1',
    title: 'Bás 📱 needs approval',
    body: 'Allow the command?',
    requestId: 'request-1',
    choices: [{ id: 'yes', kind: 'allow' as const, label: 'Allow' }],
    expiresAt: 121000
};
const pushShared = diffieHellman({ privateKey: ephemeralKey, publicKey: createPublicKey(recipientKey) });
const pushSymmetric = Buffer.from(
    hkdfSync('sha256', pushShared, Buffer.from(signing.PUSH_HKDF_SALT), Buffer.from(push.pushEncryptionInfo(pushRouting.machineId, pushRouting.handle)), 32)
);
const pushNonce = Buffer.alloc(12, 3);
const pushCipher = createCipheriv('aes-256-gcm', pushSymmetric, pushNonce, { authTagLength: 16 });
pushCipher.setAAD(Buffer.from(signing.pushRoutingMessage(pushRouting)));
const pushCiphertext = Buffer.concat([pushCipher.update(Buffer.from(JSON.stringify(pushContent))), pushCipher.final(), pushCipher.getAuthTag()]);
const unsignedPush = {
    ...pushRouting,
    pushType: 'alert' as const,
    ephemeralKey: createPublicKey(ephemeralKey).export({ format: 'jwk' }).x!,
    nonce: pushNonce.toString('base64url'),
    ciphertext: pushCiphertext.toString('base64url'),
    signature: ''
};
const signedPush = { ...unsignedPush, signature: sign(null, Buffer.from(signing.pushMessage(unsignedPush)), privateKey).toString('base64url') };
const pushEncryption = { privateKey: pushPrivateBytes.toString('base64url'), machinePublicKey: publicKey, push: signedPush, content: pushContent, now: 2000 };
const readContent = { nodeId: 'node-1', through: 999, expiresAt: 121000 };
const readNonce = Buffer.alloc(12, 4);
const readCipher = createCipheriv('aes-256-gcm', pushSymmetric, readNonce, { authTagLength: 16 });
readCipher.setAAD(Buffer.from(signing.pushRoutingMessage(pushRouting)));
const readCiphertext = Buffer.concat([readCipher.update(Buffer.from(JSON.stringify(readContent))), readCipher.final(), readCipher.getAuthTag()]);
const unsignedRead = {
    ...unsignedPush,
    pushType: 'background' as const,
    nonce: readNonce.toString('base64url'),
    ciphertext: readCiphertext.toString('base64url')
};
const pushReadEncryption = {
    ...pushEncryption,
    content: readContent,
    push: { ...unsignedRead, signature: sign(null, Buffer.from(signing.pushMessage(unsignedRead)), privateKey).toString('base64url') }
};
const widgetContent: push.PushWidgetContent = {
    widgets: {
        at: 1000,
        projects: [
            {
                id: 'app',
                waiting: [{ nodeId: 'node-1', viewId: 'canvas-1', target: 'chat', title: 'Review café 🚀', ask: { kind: 'command', more: 1 } }],
                working: [{ viewId: 'canvas-1', count: 2, since: 900 }]
            }
        ]
    },
    expiresAt: 121000
};
const widgetNonce = Buffer.alloc(12, 5);
const widgetCipher = createCipheriv('aes-256-gcm', pushSymmetric, widgetNonce, { authTagLength: 16 });
widgetCipher.setAAD(Buffer.from(signing.pushRoutingMessage(pushRouting)));
const widgetCiphertext = Buffer.concat([widgetCipher.update(Buffer.from(JSON.stringify(widgetContent))), widgetCipher.final(), widgetCipher.getAuthTag()]);
const unsignedWidget = {
    ...unsignedPush,
    pushType: 'background' as const,
    nonce: widgetNonce.toString('base64url'),
    ciphertext: widgetCiphertext.toString('base64url')
};
const pushWidgetEncryption = {
    ...pushEncryption,
    content: widgetContent,
    push: { ...unsignedWidget, signature: sign(null, Buffer.from(signing.pushMessage(unsignedWidget)), privateKey).toString('base64url') }
};
const pushActivity: push.PushActivityContent = {
    title: 'Mac',
    phase: 'needs-you',
    startedAt: 1000,
    runningCount: 1,
    attentionCount: 1,
    agents: [
        { nodeId: 'review-1', target: 'chat', title: 'Review café 🚀', phase: 'needs-you', startedAt: 900 },
        { nodeId: 'build-2', target: 'terminal', title: 'Build app', phase: 'running' }
    ]
};
/*
 * What a running tool call keeps of its output, each text as a word and how often it repeats. The answer is a length and a
 * hash, since the text itself is as long as the limit.
 */
type RepeatedText = [word: string, times: number][];
const repeated = (text: RepeatedText): string => text.map(([word, times]) => word.repeat(times)).join('');
const toolOutputCases: { output: RepeatedText | null; text: RepeatedText }[] = [
    { output: null, text: [['first line\n', 1]] },
    { output: [['a', TOOL_OUTPUT_TAIL - 1]], text: [['b', 1]] },
    { output: [['a', TOOL_OUTPUT_TAIL]], text: [['b', 1]] },
    { output: [['a', 10]], text: [['line\r\n', TOOL_OUTPUT_TAIL]] },
    // The cut falls between the halves of the rabbit, then right before it.
    {
        output: [
            ['🐇', 1],
            ['a', TOOL_OUTPUT_TAIL - 2]
        ],
        text: [['b', 1]]
    },
    {
        output: [
            ['a', 1],
            ['🐇', 1],
            ['a', TOOL_OUTPUT_TAIL - 3]
        ],
        text: [['b', 1]]
    },
    { output: [['🚀é終', 20_000]], text: [['👩🏽‍💻', 9_001]] }
];
const toolOutputFixtures = toolOutputCases.map(({ output, text }) => {
    const kept = appendToolOutput(output && repeated(output), repeated(text));

    return { output, text, length: kept.length, sha256: createHash('sha256').update(kept).digest('hex') };
});
outputs.set(
    'Tests/RuimtePulsarTests/Fixtures/wire.json',
    JSON.stringify(
        {
            pushEncryption,
            pushReadEncryption,
            pushWidgetEncryption,
            pushActivity,
            requestTypes: requestNames,
            eventTypes: eventNames,
            crypto,
            signatures: signatureFixtures,
            purposes: signing.SIGNING_PURPOSES,
            framing: framingFixtures,
            toolOutput: toolOutputFixtures,
            validations,
            tolerated,
            binding: {
                offer: offer.signal.sdp,
                answer: answerSdp,
                expected: channelBindingFixture
            }
        },
        null,
        2
    ) + '\n'
);
await writeGenerated(
    new Map([...outputs].map(([path, contents]) => [resolve(root, path), contents])),
    `${Object.keys(schemas).length} Swift wire models and TypeScript fixtures`
);
