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

export type MeasurementKey = typeof MEASUREMENT_FIELDS[number]['key'];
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
export type MeasurementAggregatePeriod = 'MONTH' | 'YEAR';
export type MeasurementAggregation = 'AVERAGE' | 'MAX';
export type MeasurementAggregateFilters = MeasurementFilters & {
    period: MeasurementAggregatePeriod;
    aggregation: MeasurementAggregation;
};
export type MeasurementAggregateRow = {
    periodStart: string;
    periodLabel: string;
    stringKey: string;
    values: Record<MeasurementKey, number | null>;
    counts: Record<MeasurementKey, number>;
};
export type MeasurementExportFilters = MeasurementFilters & {
    period?: MeasurementAggregatePeriod;
    aggregation?: MeasurementAggregation;
};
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

export async function listMeasurementHistorySeries(filters: MeasurementFilters, signal?: AbortSignal): Promise<MeasurementRecord[]> {
    const records = new Map<number, MeasurementRecord>();
    const visited = new Set<string>();
    let cursor: string | undefined;
    do {
        if (signal?.aborted) throw new BmsBackendError('The history graph request was cancelled.');
        const page = await listMeasurementHistory({ ...filters, cursor, limit: 500 });
        if (signal?.aborted) throw new BmsBackendError('The history graph request was cancelled.');
        for (const record of page.records) {
            if (!records.has(record.id)) records.set(record.id, record);
        }
        if (page.nextCursor && visited.has(page.nextCursor)) {
            throw new BmsBackendError('The history graph did not advance to the next page.');
        }
        cursor = page.nextCursor ?? undefined;
        if (cursor) visited.add(cursor);
    } while (cursor);
    return [...records.values()];
}

export async function listMeasurementHistoryAggregates(filters: MeasurementAggregateFilters & { cursor?: string; limit?: number }) {
    const response = record(await bmsRpc('bms.monitoring.measurementHistory.aggregate', filters));
    if (!Array.isArray(response.rows)) throw new BmsBackendError('The backend omitted aggregated measurement history.');
    const rows: MeasurementAggregateRow[] = response.rows.map(value => {
        const row = record(value);
        const values = record(row.values), counts = record(row.counts);
        const savedValues = {} as MeasurementAggregateRow['values'];
        const savedCounts = {} as MeasurementAggregateRow['counts'];
        for (const field of MEASUREMENT_FIELDS) {
            const count = requiredNumber(counts[field.key], 'aggregate sample count');
            if (!Number.isInteger(count) || count < 0) throw new BmsBackendError('The backend returned an invalid aggregate sample count.');
            savedValues[field.key] = numeric(values[field.key]);
            savedCounts[field.key] = count;
        }
        return {
            periodStart: requiredText(row.periodStart, 'aggregate period start'),
            periodLabel: requiredText(row.periodLabel, 'aggregate period label'),
            stringKey: requiredText(row.stringKey, 'string key'), values: savedValues, counts: savedCounts
        };
    });
    return { rows, nextCursor: text(response.nextCursor) };
}

export async function listMeasurementHistoryAggregateSeries(filters: MeasurementAggregateFilters, signal?: AbortSignal): Promise<MeasurementAggregateRow[]> {
    const records = new Map<string, MeasurementAggregateRow>();
    const visited = new Set<string>();
    let cursor: string | undefined;
    do {
        if (signal?.aborted) throw new BmsBackendError('The history summary request was cancelled.');
        const page = await listMeasurementHistoryAggregates({ ...filters, cursor, limit: 500 });
        if (signal?.aborted) throw new BmsBackendError('The history summary request was cancelled.');
        for (const row of page.rows) {
            const key = `${row.stringKey}\0${row.periodStart}`;
            if (!records.has(key)) records.set(key, row);
        }
        if (page.nextCursor && visited.has(page.nextCursor)) {
            throw new BmsBackendError('The history summary did not advance to the next page.');
        }
        cursor = page.nextCursor ?? undefined;
        if (cursor) visited.add(cursor);
    } while (cursor);
    return [...records.values()];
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
export async function exportMeasurementHistory(filters: MeasurementExportFilters & { cursor?: string; limit?: number }) {
    const response = record(await bmsRpc('bms.monitoring.measurementHistory.export', filters));
    if (response.contentType !== 'text/csv' || typeof response.content !== 'string') throw new BmsBackendError('The backend returned an invalid history export.');
    return { filename: requiredText(response.filename, 'export filename'), content: response.content, contentType: 'text/csv', nextCursor: text(response.nextCursor) };
}
export async function downloadMeasurementHistory(filters: MeasurementExportFilters) {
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
    if (value === 'LIVE_AVERAGE') return 'Live cell average';
    return value.toLowerCase().split('_').map(word => word.charAt(0).toUpperCase() + word.slice(1)).join(' ');
}
export function historyTime(value: string | null): string {
    if (!value) return '—';
    const instant = new Date(value);
    return Number.isNaN(instant.getTime()) ? '—' : instant.toLocaleString(undefined, { timeZone: 'Asia/Ho_Chi_Minh', hour12: false });
}
export type HistoryRangePrecision = 'minute' | 'date' | 'hour' | 'month' | 'year';

export function historyRange(from: string, to: string, precision: HistoryRangePrecision = 'minute'): { from?: string; to?: string } {
    const patterns = {
        date: /^\d{4}-\d{2}-\d{2}$/,
        hour: /^\d{4}-\d{2}-\d{2}T(?:[01]\d|2[0-3])$/,
        month: /^\d{4}-(?:0[1-9]|1[0-2])$/,
        year: /^\d{4}$/
    };
    const offset = 7 * 60 * 60 * 1000;
    const convert = (value: string, inclusiveEnd: boolean) => {
        if (!value) return undefined;
        // Inputs are explicitly labelled UTC+07:00; never depend on browser timezone.
        if (precision === 'minute') {
            const instant = new Date(`${value}:00+07:00`);
            if (Number.isNaN(instant.getTime())) throw new Error('Enter a valid date and time.');
            return instant.toISOString();
        }
        if (!patterns[precision].test(value) || Number(value.slice(0, 4)) < 1) {
            throw new Error(`Enter a valid ${precision}.`);
        }
        const calendarDate = precision === 'year' ? `${value}-01-01`
            : precision === 'month' ? `${value}-01` : value.slice(0, 10);
        const local = precision === 'hour' ? `${value}:00:00` : `${calendarDate}T00:00:00`;
        const instant = new Date(`${local}+07:00`);
        if (Number.isNaN(instant.getTime())
            || new Date(instant.getTime() + offset).toISOString().slice(0, 10) !== calendarDate) {
            throw new Error(`Enter a valid ${precision}.`);
        }
        if (!inclusiveEnd) return instant.toISOString();
        let end: number;
        if (precision === 'year' || precision === 'month') {
            const nextPeriod = new Date(`${calendarDate}T00:00:00Z`);
            if (precision === 'year') nextPeriod.setUTCFullYear(nextPeriod.getUTCFullYear() + 1);
            else nextPeriod.setUTCMonth(nextPeriod.getUTCMonth() + 1);
            end = nextPeriod.getTime() - offset - 1;
        } else {
            end = instant.getTime() + (precision === 'date' ? 24 : 1) * 60 * 60 * 1000 - 1;
        }
        // The API upper bound is inclusive and PostgreSQL keeps microseconds.
        return new Date(end).toISOString().replace('.999Z', '.999999Z');
    };
    const start = convert(from, false), end = convert(to, true);
    if (start && end && new Date(start).getTime() >= new Date(end).getTime()) {
        throw new Error('The end time must be later than the start time.');
    }
    return { from: start, to: end };
}

/** Ten calendar years ending in the current UTC+07 year, newest first. */
export function historyCalendarYears(now = new Date()): number[] {
    if (!Number.isFinite(now.getTime())) throw new RangeError('Invalid current time.');
    const year = new Date(now.getTime() + 7 * 60 * 60 * 1000).getUTCFullYear();
    return Array.from({ length: 10 }, (_, index) => year - index);
}
