import { bmsRpc, BmsBackendError } from './bms-api';

export type AlarmPolicyValues = {
    lowCellDeviationFraction: number;
    highCellDeviationFraction: number;
    batteryVoltageLowV: number;
    batteryVoltageHighV: number;
    resistanceBaselineMultiplier: number;
    cellTemperatureAboveAverageC: number;
    cellTemperatureAboveAmbientC: number;
    floatCurrentBaselineMultiplier: number;
    chargeOvercurrentCapacityFraction: number;
    lowSocPct: number;
    highAmbientTemperatureC: number;
    midpointImbalanceV: number;
};

export type AlarmPolicy = {
    stringKey: string;
    version: number;
    mode: 'DEFAULT' | 'CUSTOM';
    policy: AlarmPolicyValues;
    editable: boolean;
    updatedAt: string | null;
    updatedBy: string | null;
};

export const ALARM_TYPES = [
    'LOW_CELL_VOLTAGE', 'HIGH_CELL_VOLTAGE', 'BATTERY_VOLTAGE_LOW', 'BATTERY_VOLTAGE_HIGH',
    'CELL_RESISTANCE', 'CELL_TEMPERATURE', 'FLOAT_CHARGE_OVERCURRENT', 'CHARGE_OVERCURRENT',
    'LOW_SOC', 'HIGH_AMBIENT_TEMPERATURE', 'MIDPOINT_VOLTAGE', 'SENSOR_MODULE_FAILURE'
] as const;

const POLICY_KEYS: (keyof AlarmPolicyValues)[] = [
    'lowCellDeviationFraction', 'highCellDeviationFraction', 'batteryVoltageLowV', 'batteryVoltageHighV',
    'resistanceBaselineMultiplier', 'cellTemperatureAboveAverageC', 'cellTemperatureAboveAmbientC',
    'floatCurrentBaselineMultiplier', 'chargeOvercurrentCapacityFraction', 'lowSocPct',
    'highAmbientTemperatureC', 'midpointImbalanceV'
];

function record(value: unknown): Record<string, unknown> {
    if (value === null || typeof value !== 'object' || Array.isArray(value)) {
        throw new BmsBackendError('The backend returned an invalid monitoring response.');
    }
    return value as Record<string, unknown>;
}
function text(value: unknown): string | null { return typeof value === 'string' && value ? value : null; }
function numeric(value: unknown): number | null {
    return typeof value === 'number' && Number.isFinite(value) ? value : null;
}
function requiredNumber(value: unknown, field: string): number {
    const result = numeric(value);
    if (result === null) throw new BmsBackendError(`The backend returned an invalid ${field}.`);
    return result;
}
function requiredText(value: unknown, field: string): string {
    const result = text(value);
    if (!result) throw new BmsBackendError(`The backend returned an invalid ${field}.`);
    return result;
}
function policyResponse(value: unknown): AlarmPolicy {
    const response = record(value), rawPolicy = record(response.policy);
    const policy = Object.fromEntries(POLICY_KEYS.map(key => [key, requiredNumber(rawPolicy[key], key)])) as AlarmPolicyValues;
    if (response.mode !== 'DEFAULT' && response.mode !== 'CUSTOM') throw new BmsBackendError('Unknown alarm policy mode.');
    return { stringKey: requiredText(response.stringKey, 'string key'), version: requiredNumber(response.version, 'policy version'),
        mode: response.mode, policy, editable: response.editable === true,
        updatedAt: text(response.updatedAt), updatedBy: text(response.updatedBy) };
}
export async function getAlarmPolicy(stringKey: string): Promise<AlarmPolicy> {
    return policyResponse(await bmsRpc('bms.monitoring.alarmPolicy.get', { stringKey }));
}
export async function saveAlarmPolicy(input: { stringKey: string; expectedVersion: number; mode: AlarmPolicy['mode']; policy: AlarmPolicyValues }): Promise<AlarmPolicy> {
    return policyResponse(await bmsRpc('bms.monitoring.alarmPolicy.save', input));
}

export const MEASUREMENT_REASONS = [
    'PERIODIC_30M', 'CURRENT_5M', 'CURRENT_ABOVE_0_1C', 'CURRENT_RESUMED',
    'VOLTAGE_OUTSIDE_FLOAT_BAND', 'FLOAT_VOLTAGE_ALARM', 'DISCHARGING_30M', 'DISCHARGE_10AH', 'DISCHARGE_TEST_RESULT'
] as const;

// Calibration evidence preserves its original validity classification; VALID
// must not be relabelled as a physical FRESH observation during normalization.
export const MEASUREMENT_QUALITIES = [
    'FRESH', 'PARTIAL', 'VALID', 'STALE', 'CONFIGURATION_MISMATCH',
    'CURRENT_UNAVAILABLE', 'CELL_DATA_INCOMPLETE', 'INVALID'
] as const;

export const MEASUREMENT_FIELDS = [
    { key: 'batteryVoltageV', label: 'Battery voltage', unit: 'V', digits: 2 },
    { key: 'midpointVoltageV', label: 'Midpoint voltage (Left)', unit: 'V', digits: 2 },
    { key: 'batteryCurrentA', label: 'Battery current', unit: 'A', digits: 2 },
    { key: 'batteryPowerW', label: 'Battery power', unit: 'W', digits: 2 },
    { key: 'floatCurrentA', label: 'Float current', unit: 'A', digits: 2 },
    { key: 'minCellVoltageV', label: 'Minimum cell voltage', unit: 'V', digits: 3, cell: 'minVoltageCellIndex' },
    { key: 'maxCellVoltageV', label: 'Maximum cell voltage', unit: 'V', digits: 3, cell: 'maxVoltageCellIndex' },
    { key: 'averageCellVoltageV', label: 'Average cell voltage', unit: 'V', digits: 3 },
    { key: 'maxCellResistanceUohm', label: 'Maximum cell resistance', unit: 'µΩ', digits: 1, cell: 'maxResistanceCellIndex' },
    { key: 'averageCellResistanceUohm', label: 'Average cell resistance', unit: 'µΩ', digits: 1 },
    { key: 'ambientTemperatureC', label: 'Ambient temperature', unit: '°C', digits: 1 },
    { key: 'maxCellTemperatureC', label: 'Maximum cell temperature', unit: '°C', digits: 1, cell: 'maxTemperatureCellIndex' },
    { key: 'averageCellTemperatureC', label: 'Average cell temperature', unit: '°C', digits: 1 },
    { key: 'batterySocPct', label: 'Battery SoC', unit: '%', digits: 1 },
    { key: 'remainingDischargeHours', label: 'Remaining discharge time', unit: 'h', digits: 2 },
    { key: 'batterySohAveragePct', label: 'Battery SoH (average)', unit: '%', digits: 1 },
    { key: 'minimumCellSohPct', label: 'Cell SoH (minimum)', unit: '%', digits: 1, cell: 'minimumSohCellIndex' }
] as const;

type MeasurementKey = typeof MEASUREMENT_FIELDS[number]['key'];
type ExtremeCellKey = 'minVoltageCellIndex' | 'maxVoltageCellIndex' | 'maxResistanceCellIndex' | 'maxTemperatureCellIndex' | 'minimumSohCellIndex';
export type MeasurementReason = {
    code: string; occurrenceNumber: number; dueAt: string | null; thresholdValue: number | null;
    observedValue: number | null; referenceValue: number | null; milestoneAh: number | null;
};
export type MeasurementRecord = Record<MeasurementKey | ExtremeCellKey, number | null> & {
    id: number; stringKey: string; measuredAt: string; qualityCode: string;
    coverageCount: number | null; configuredCellCount: number | null; eligibilitySource: string | null;
    availabilityWarning: string | null; socMethod: string | null; sohMethod: string | null;
    reasons: MeasurementReason[];
};
export type MeasurementCell = {
    cellIndex: number; voltageV: number | null; resistanceUohm: number | null;
    temperatureC: number | null; socPct: number | null; sohPct: number | null; qualityCode: string;
};
export type MeasurementFilters = { stringKey?: string; from?: string; to?: string; reason?: string; quality?: string };
export type MeasurementPage = { records: MeasurementRecord[]; nextCursor: string | null };
export const USED_CONFIG_FIELDS = [
    { key: 'display_name', label: 'String name', unit: '' },
    { key: 'string_index', label: 'String index', unit: '' },
    { key: 'cell_count', label: 'Cell count', unit: '' },
    { key: 'brand', label: 'Cell brand', unit: '' },
    { key: 'model', label: 'Cell model', unit: '' },
    { key: 'capacity_ah', label: 'Rated capacity', unit: 'Ah' },
    { key: 'rated_resistance_uohm', label: 'Rated resistance', unit: 'µΩ' },
    { key: 'cutoff_voltage', label: 'Cutoff voltage', unit: 'V/cell' },
    { key: 'float_voltage', label: 'Float voltage', unit: 'V/cell' },
    { key: 'boost_voltage', label: 'Boost voltage', unit: 'V/cell' },
    { key: 'float_voltage_tolerance_v', label: 'Float voltage tolerance', unit: 'V/cell' },
    { key: 'boost_voltage_tolerance_v', label: 'Boost voltage tolerance', unit: 'V/cell' },
    { key: 'bridge_id', label: 'Bridge', unit: '' },
    { key: 'start_ta_unit_id', label: 'First TA address', unit: '' },
    { key: 'soc_checkpoint_policy', label: 'SoC checkpoint policy', unit: '' }
] as const;

export type MeasurementDetail = {
    record: MeasurementRecord;
    cells: MeasurementCell[];
    usedConfig: Partial<Record<typeof USED_CONFIG_FIELDS[number]['key'], string | number>>;
};

function measurementRecord(value: unknown): MeasurementRecord {
    const item = record(value);
    if (!Array.isArray(item.reasons)) throw new BmsBackendError('The backend omitted measurement reasons.');
    const measurements = Object.fromEntries(MEASUREMENT_FIELDS.map(field => [field.key, numeric(item[field.key])])) as Record<MeasurementKey, number | null>;
    return { ...measurements, id: requiredNumber(item.id, 'record ID'), stringKey: requiredText(item.stringKey, 'string key'),
        measuredAt: requiredText(item.measuredAt, 'measurement time'), qualityCode: requiredText(item.qualityCode, 'measurement quality'),
        coverageCount: numeric(item.coverageCount), configuredCellCount: numeric(item.configuredCellCount), eligibilitySource: text(item.eligibilitySource),
        availabilityWarning: text(item.availabilityWarning), socMethod: text(item.socMethod), sohMethod: text(item.sohMethod),
        minVoltageCellIndex: numeric(item.minVoltageCellIndex), maxVoltageCellIndex: numeric(item.maxVoltageCellIndex),
        maxResistanceCellIndex: numeric(item.maxResistanceCellIndex), maxTemperatureCellIndex: numeric(item.maxTemperatureCellIndex), minimumSohCellIndex: numeric(item.minimumSohCellIndex),
        reasons: item.reasons.map(value => { const reason = record(value); return {
            code: requiredText(reason.code, 'measurement reason'), occurrenceNumber: requiredNumber(reason.occurrenceNumber, 'reason occurrence'),
            dueAt: text(reason.dueAt), thresholdValue: numeric(reason.thresholdValue), observedValue: numeric(reason.observedValue),
            referenceValue: numeric(reason.referenceValue), milestoneAh: numeric(reason.milestoneAh)
        }; }) };
}
export async function listMeasurementHistory(filters: MeasurementFilters & { cursor?: string; limit?: number } = {}): Promise<MeasurementPage> {
    const response = record(await bmsRpc('bms.monitoring.measurementHistory.list', filters));
    if (!Array.isArray(response.records)) throw new BmsBackendError('The backend omitted measurement history records.');
    return { records: response.records.map(measurementRecord), nextCursor: text(response.nextCursor) };
}
export async function getMeasurementHistory(recordId: number): Promise<MeasurementDetail> {
    const response = record(await bmsRpc('bms.monitoring.measurementHistory.get', { recordId }));
    if (!Array.isArray(response.cells)) throw new BmsBackendError('The backend omitted measurement evidence.');
    const settings = response.usedConfig == null ? {} : record(response.usedConfig);
    const usedConfig: MeasurementDetail['usedConfig'] = {};
    for (const { key } of USED_CONFIG_FIELDS) {
        const value = settings[key];
        if (typeof value === 'string' || (typeof value === 'number' && Number.isFinite(value))) {
            usedConfig[key] = value;
        }
    }
    return { record: measurementRecord(response.record), usedConfig, cells: response.cells.map(value => {
        const cell = record(value);
        return { cellIndex: requiredNumber(cell.cellIndex, 'cell index'), voltageV: numeric(cell.voltageV), resistanceUohm: numeric(cell.resistanceUohm),
            temperatureC: numeric(cell.temperatureC), socPct: numeric(cell.socPct), sohPct: numeric(cell.sohPct), qualityCode: requiredText(cell.qualityCode, 'cell quality') };
    }) };
}
export async function exportMeasurementHistory(filters: MeasurementFilters & { cursor?: string; limit?: number }) {
    const response = record(await bmsRpc('bms.monitoring.measurementHistory.export', filters));
    if (response.contentType !== 'text/csv' || typeof response.content !== 'string') throw new BmsBackendError('The backend returned an invalid history export.');
    return { filename: requiredText(response.filename, 'export filename'), content: response.content, contentType: 'text/csv', nextCursor: text(response.nextCursor) };
}
export async function downloadMeasurementHistory(filters: MeasurementFilters) {
    const parts: string[] = [], visited = new Set<string>();
    let cursor: string | undefined, filename = '';
    do {
        const result = await exportMeasurementHistory({ ...filters, cursor, limit: 500 });
        if (!filename) { filename = result.filename; parts.push(result.content); }
        else {
            // Every bounded page repeats the same single-line CSV header.
            const headerEnd = result.content.indexOf('\n');
            if (headerEnd < 0) throw new BmsBackendError('The history export page has no CSV header.');
            parts.push(result.content.slice(headerEnd + 1));
        }
        if (result.nextCursor && visited.has(result.nextCursor)) throw new BmsBackendError('The history export did not advance to the next page.');
        cursor = result.nextCursor ?? undefined;
        if (cursor) visited.add(cursor);
    } while (cursor);
    const url = URL.createObjectURL(new Blob(parts, { type: 'text/csv;charset=utf-8' }));
    try {
        const link = document.createElement('a');
        link.href = url;
        link.download = filename;
        link.click();
    } finally { setTimeout(() => URL.revokeObjectURL(url), 1000); }
}

export function monitoringLabel(value: string): string {
    return value.toLowerCase().split('_').map(word => word.charAt(0).toUpperCase() + word.slice(1)).join(' ');
}
export function historyTime(value: string | null): string {
    if (!value) return '—';
    const instant = new Date(value);
    return Number.isNaN(instant.getTime()) ? '—' : instant.toLocaleString(undefined, { timeZone: 'Asia/Ho_Chi_Minh', hour12: false });
}
export function historyRange(from: string, to: string): { from?: string; to?: string } {
    const convert = (value: string) => {
        if (!value) return undefined;
        // Inputs are explicitly labelled UTC+07:00; never depend on browser timezone.
        const instant = new Date(`${value}:00+07:00`);
        if (Number.isNaN(instant.getTime())) throw new Error('Enter a valid date and time.');
        return instant.toISOString();
    };
    const start = convert(from), end = convert(to);
    if (start && end && start >= end) throw new Error('The end time must be later than the start time.');
    return { from: start, to: end };
}
