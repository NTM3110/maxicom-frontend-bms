import { bmsRpc, BmsBackendError } from './bms-api';

export type IoMode = 'AUTO' | 'MANUAL_TEST';
export type IoSlot = { stringKey: string | null; dataAlarmTypes: string[] };
export type IoConfig = {
    version: number; enabled: boolean; portName: string; baudRate: number; dataBits: number;
    parity: 'NONE' | 'EVEN' | 'ODD' | 'MARK' | 'SPACE'; stopBits: 'ONE' | 'ONE_POINT_FIVE' | 'TWO'; unitId: number; slots: IoSlot[];
};
export type IoConnection = Pick<IoConfig, 'enabled' | 'portName' | 'unitId'>;
export type IoControl = { mode: IoMode; slots: IoSlot[] };
export type IoOutput = {
    channel: number; stringKey: string | null; kind: 'DATA_ALARM' | 'SENSOR_MODULE_FAILURE';
    actual: boolean | null; desired: boolean | null; confirmed: boolean; pending: boolean;
    sourceState: 'ACTIVE' | 'INACTIVE' | 'UNKNOWN' | 'UNASSIGNED' | 'MANUAL'; activeAlarms: string[];
};
export type IoConnectionTest = {
    runId: string; configVersion: number; status: 'RUNNING' | 'PASSED' | 'FAILED';
    startedAt: string; finishedAt: string | null;
    log: { timestamp: string; step: string; message: string }[];
};
export type IoEnvelope = {
    config: IoConfig;
    status: {
        mode: IoMode; modeVersion: number; connection: 'DISABLED' | 'CONNECTING' | 'ONLINE' | 'OFFLINE';
        sourceReady: boolean; lastReadAt: string | null; lastError: string | null;
        connectionTest: IoConnectionTest | null;
        inputs: { channel: number; value: boolean | null }[]; outputs: IoOutput[];
    };
    ports: { portName: string; displayName: string; available: boolean; selected: boolean; ownerIds: string[]; reason: string | null }[];
    strings: { stringKey: string; alias: string }[];
    dataAlarmTypes: string[];
};

function invalid(): never { throw new BmsBackendError('The backend returned an invalid I/O Module response.'); }
function object(value: unknown): Record<string, unknown> {
    return value !== null && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : invalid();
}
function list(value: unknown): unknown[] { return Array.isArray(value) ? value : invalid(); }
function text(value: unknown): string { return typeof value === 'string' ? value : invalid(); }
function nullableText(value: unknown): string | null { return value === null ? null : text(value); }
function bool(value: unknown): boolean { return typeof value === 'boolean' ? value : invalid(); }
function nullableBool(value: unknown): boolean | null { return value === null ? null : bool(value); }
function integer(value: unknown, min: number, max = Number.MAX_SAFE_INTEGER): number {
    return typeof value === 'number' && Number.isSafeInteger(value) && value >= min && value <= max ? value : invalid();
}
function choice<T extends string>(value: unknown, values: readonly T[]): T {
    return typeof value === 'string' && values.includes(value as T) ? value as T : invalid();
}
function texts(value: unknown): string[] { return list(value).map(text); }
function four<T extends { channel: number }>(values: T[]): T[] {
    if (values.length !== 4 || new Set(values.map(value => value.channel)).size !== 4) invalid();
    return values.sort((a, b) => a.channel - b.channel);
}
function connectionTest(value: unknown): IoConnectionTest | null {
    // Older backends have no diagnostic result yet; do not turn that into success.
    if (value === null || value === undefined) return null;
    const raw = object(value);
    return {
        runId: text(raw.runId), configVersion: integer(raw.configVersion, 0),
        status: choice(raw.status, ['RUNNING', 'PASSED', 'FAILED']),
        startedAt: text(raw.startedAt), finishedAt: nullableText(raw.finishedAt),
        log: list(raw.log).map(value => {
            const entry = object(value);
            return { timestamp: text(entry.timestamp), step: text(entry.step), message: text(entry.message) };
        })
    };
}
/** Decode only authoritative state. Missing or malformed bits must never become OFF. */
export function decodeIoEnvelope(value: unknown): IoEnvelope {
    const raw = object(value), config = object(raw.config), status = object(raw.status);
    const slots = list(config.slots).map(value => {
        const slot = object(value); return { stringKey: nullableText(slot.stringKey), dataAlarmTypes: texts(slot.dataAlarmTypes) };
    });
    if (slots.length !== 2) invalid();
    const decodedConfig: IoConfig = {
        version: integer(config.version, 0), enabled: bool(config.enabled), portName: text(config.portName),
        baudRate: integer(config.baudRate, 1), dataBits: integer(config.dataBits, 5, 8),
        parity: choice(config.parity, ['NONE', 'EVEN', 'ODD', 'MARK', 'SPACE']),
        stopBits: choice(config.stopBits, ['ONE', 'ONE_POINT_FIVE', 'TWO']),
        unitId: integer(config.unitId, 1, 254), slots
    };
    // A disabled I/O module may point at a canonical port configured for another
    // device. Show its real format; enabling still requires an I/O-supported format.
    if (decodedConfig.enabled && (decodedConfig.dataBits !== 8 || ['MARK', 'SPACE'].includes(decodedConfig.parity)
        || decodedConfig.stopBits === 'ONE_POINT_FIVE' || ![2400, 4800, 9600, 19200, 38400].includes(decodedConfig.baudRate))) invalid();
    return {
        config: decodedConfig,
        status: {
            mode: choice(status.mode, ['AUTO', 'MANUAL_TEST']), modeVersion: integer(status.modeVersion, 0),
            connection: choice(status.connection, ['DISABLED', 'CONNECTING', 'ONLINE', 'OFFLINE']),
            sourceReady: bool(status.sourceReady), lastReadAt: nullableText(status.lastReadAt), lastError: nullableText(status.lastError),
            connectionTest: connectionTest(status.connectionTest),
            inputs: four(list(status.inputs).map(value => {
                const input = object(value); return { channel: integer(input.channel, 1, 4), value: nullableBool(input.value) };
            })),
            outputs: four(list(status.outputs).map(value => {
                const output = object(value);
                return {
                    channel: integer(output.channel, 1, 4), stringKey: nullableText(output.stringKey),
                    kind: choice(output.kind, ['DATA_ALARM', 'SENSOR_MODULE_FAILURE']), actual: nullableBool(output.actual),
                    desired: nullableBool(output.desired), confirmed: bool(output.confirmed), pending: bool(output.pending),
                    sourceState: choice(output.sourceState, ['ACTIVE', 'INACTIVE', 'UNKNOWN', 'UNASSIGNED', 'MANUAL']), activeAlarms: texts(output.activeAlarms)
                };
            }))
        },
        ports: list(raw.ports).map(value => {
            const port = object(value);
            return { portName: text(port.portName), displayName: text(port.displayName), available: bool(port.available),
                selected: bool(port.selected), ownerIds: texts(port.ownerIds), reason: nullableText(port.reason) };
        }),
        strings: list(raw.strings).map(value => {
            const string = object(value); return { stringKey: text(string.stringKey), alias: text(string.alias) };
        }),
        dataAlarmTypes: texts(raw.dataAlarmTypes)
    };
}

export async function getIoModule(): Promise<IoEnvelope> {
    return decodeIoEnvelope(await bmsRpc('bms.ioModule.get'));
}
export async function testIoConnection(expectedVersion: number): Promise<IoEnvelope> {
    return decodeIoEnvelope(await bmsRpc('bms.ioModule.testConnection', { expectedVersion }));
}
export async function saveIoConnection(connection: IoConnection, expectedVersion: number): Promise<IoEnvelope> {
    return decodeIoEnvelope(await bmsRpc('bms.ioModule.saveConnection', { expectedVersion, connection }));
}
export async function saveIoControl(control: IoControl, expectedVersion: number, expectedModeVersion: number): Promise<IoEnvelope> {
    return decodeIoEnvelope(await bmsRpc('bms.ioModule.saveControl', { expectedVersion, ...control, expectedModeVersion }));
}
export function saveIoModule(config: IoConfig): Promise<IoEnvelope>;
export function saveIoModule(config: IoConfig, mode: IoMode, expectedModeVersion: number): Promise<IoEnvelope>;
export async function saveIoModule(config: IoConfig, mode?: IoMode, expectedModeVersion?: number): Promise<IoEnvelope> {
    const { version, ...settings } = config;
    const control = mode === undefined ? {} : { mode, expectedModeVersion };
    return decodeIoEnvelope(await bmsRpc('bms.ioModule.save', { expectedVersion: version, config: settings, ...control }));
}
export async function setIoMode(mode: IoMode, expectedModeVersion: number): Promise<IoEnvelope> {
    return decodeIoEnvelope(await bmsRpc('bms.ioModule.setMode', { mode, expectedModeVersion }));
}
export async function setIoOutput(channel: number, value: boolean, expectedModeVersion: number): Promise<IoEnvelope> {
    const response = object(await bmsRpc('bms.ioModule.setOutput', { channel, value, expectedModeVersion }));
    if (response.accepted !== true) throw new BmsBackendError('The relay command was not accepted.');
    return decodeIoEnvelope(response);
}
