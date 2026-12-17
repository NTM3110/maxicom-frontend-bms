import { bmsRpc, BmsBackendError } from './bms-api';

export const ALARM_RECOVERY_MARGINS = [
    { key: 'lowCellVoltageClearHysteresisPct', label: 'Low cell voltage', unit: '% of threshold' },
    { key: 'highCellVoltageClearHysteresisPct', label: 'High cell voltage', unit: '% of threshold' },
    { key: 'batteryVoltageLowClearHysteresisV', label: 'Low battery voltage', unit: 'V' },
    { key: 'batteryVoltageHighClearHysteresisV', label: 'High battery voltage', unit: 'V' },
    { key: 'cellResistanceClearHysteresisPct', label: 'Cell resistance', unit: '% of threshold' },
    { key: 'cellTemperatureClearHysteresisC', label: 'Cell temperature', unit: '°C' },
    { key: 'floatChargeOvercurrentClearHysteresisPct', label: 'Float charge overcurrent', unit: '% of threshold' },
    { key: 'chargeOvercurrentClearHysteresisPct', label: 'Charge overcurrent', unit: '% of threshold' },
    { key: 'lowSocClearHysteresisPercentagePoints', label: 'Low SoC', unit: 'percentage points' },
    { key: 'highAmbientTemperatureClearHysteresisC', label: 'High ambient temperature', unit: '°C' },
    { key: 'midpointVoltageClearHysteresisV', label: 'Midpoint voltage', unit: 'V' }
] as const;

export type AlarmRecoveryMargin = typeof ALARM_RECOVERY_MARGINS[number]['key'];
export type AlarmProcessorSettings = Record<AlarmRecoveryMargin, number> & {
    enabled: boolean;
    pollSeconds: number;
    clearSamples: number;
};

export type AlarmProcessorState = AlarmProcessorSettings & {
    debugLoggingEnabled: boolean;
    applied: boolean;
    running: boolean;
    databaseAvailable: boolean;
    providerCount: number;
};

function booleanField(value: unknown): boolean {
    if (typeof value !== 'boolean') throw new BmsBackendError('Invalid alarm processor response.');
    return value;
}

function numberField(value: unknown, min = 0, integer = false): number {
    if (typeof value !== 'number' || !Number.isFinite(value) || value < min ||
        (integer && !Number.isSafeInteger(value))) {
        throw new BmsBackendError('Invalid alarm processor response.');
    }
    return value;
}

function decode(value: unknown): AlarmProcessorState {
    if (!value || typeof value !== 'object' || Array.isArray(value)) throw new BmsBackendError('Invalid alarm processor response.');
    const raw = value as Record<string, unknown>;
    const margins = Object.fromEntries(
        ALARM_RECOVERY_MARGINS.map(({ key }) => [key, numberField(raw[key])])
    ) as Record<AlarmRecoveryMargin, number>;
    return {
        ...margins,
        enabled: booleanField(raw.enabled),
        pollSeconds: numberField(raw.pollSeconds, 1, true),
        clearSamples: numberField(raw.clearSamples, 1, true),
        debugLoggingEnabled: booleanField(raw.debugLoggingEnabled),
        applied: booleanField(raw.applied),
        running: booleanField(raw.running),
        databaseAvailable: booleanField(raw.databaseAvailable),
        providerCount: numberField(raw.providerCount, 0, true)
    };
}

export async function getAlarmProcessor(): Promise<AlarmProcessorState> {
    return decode(await bmsRpc('bms.monitoring.alarmProcessor.get'));
}

export async function updateAlarmProcessor(settings: AlarmProcessorSettings): Promise<AlarmProcessorState> {
    return decode(await bmsRpc('bms.monitoring.alarmProcessor.update', { settings }));
}

export async function setAlarmProcessorDebugLogging(enabled: boolean): Promise<AlarmProcessorState> {
    return decode(await bmsRpc('bms.monitoring.alarmProcessor.setDebugLogging', { enabled }));
}
