import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { runInNewContext } from 'node:vm';
import ts from 'typescript';

// Exercise the real API boundary with a controlled RPC transport, without touching a device.
const source = readFileSync(new URL('../src/lib/services/bms-monitoring-history.ts', import.meta.url), 'utf8');
const { outputText } = ts.transpileModule(source, { compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS } });
class BackendError extends Error {}
function client(response, globals = {}) {
    const requests = [], exports = {};
    runInNewContext(outputText, { exports, require: () => ({ BmsBackendError: BackendError, bmsRpc: async (method, params) => {
        requests.push({ method, params });
        if (response instanceof Error) throw response;
        return typeof response === 'function' ? response(requests.length, method, params) : response;
    } }), ...globals });
    return { api: exports, requests };
}
const reason = { code: 'DISCHARGE_10AH', occurrenceNumber: 3, dueAt: null, thresholdValue: null,
    observedValue: 30.8, referenceValue: null, milestoneAh: 30 };
const sample = { id: 42, stringKey: 'str2', measuredAt: '2026-10-29T03:00:00Z', qualityCode: 'PARTIAL',
    coverageCount: 109, configuredCellCount: 110, eligibilitySource: 'CURRENT_INFERRED', batteryVoltageV: 0,
    batteryCurrentA: -5.5, midpointVoltageV: null, batterySohAveragePct: 95.5, minimumCellSohPct: 76,
    minimumSohCellIndex: 7, reasons: [reason, { ...reason, occurrenceNumber: 4, milestoneAh: 40 }] };

test('History keeps zero, missing metrics, current sign, separate SoH mean/min, IDs and multiple real milestones', async () => {
    const { api, requests } = client({ records: [sample], nextCursor: 'next-42' });
    const result = await api.listMeasurementHistory({ stringKey: 'str2', cursor: 'before-50', reason: 'DISCHARGE_10AH', limit: 50 });
    assert.equal(result.records[0].batteryVoltageV, 0);
    assert.equal(result.records[0].midpointVoltageV, null);
    assert.equal(result.records[0].batteryCurrentA, -5.5);
    assert.equal(result.records[0].batterySohAveragePct, 95.5);
    assert.equal(result.records[0].minimumCellSohPct, 76);
    assert.equal(result.records[0].minimumSohCellIndex, 7);
    assert.equal(result.records[0].reasons.length, 2);
    assert.equal(result.records[0].reasons[1].milestoneAh, 40);
    assert.equal(result.records[0].eligibilitySource, 'CURRENT_INFERRED');
    assert.equal(result.nextCursor, 'next-42');
    assert.equal(requests[0].method, 'bms.monitoring.measurementHistory.list');
    assert.equal(requests[0].params.cursor, 'before-50');
    assert.equal(api.MEASUREMENT_FIELDS.length, 17);
});
test('Invalid history responses cannot masquerade as an empty successful history', async () => {
    for (const response of [{}, { records: [null] }, { records: [{ ...sample, id: null }] }, { records: [{ ...sample, reasons: undefined }] }]) {
        const { api } = client(response);
        await assert.rejects(api.listMeasurementHistory(), BackendError);
    }
});
test('Graph history consumes every bounded filtered page and deduplicates overlapping records', async () => {
    const older = { ...sample, id: 41, stringKey: 'str1', measuredAt: '2026-10-28T03:00:00Z', batteryVoltageV: null };
    const { api, requests } = client(index => index === 1
        ? { records: [sample], nextCursor: 'older' }
        : { records: [sample, older], nextCursor: null });
    const filters = { stringKey: 'str2', from: '2026-10-01T00:00:00Z', reason: 'DISCHARGE_10AH', quality: 'PARTIAL' };
    const records = await api.listMeasurementHistorySeries(filters);
    assert.deepEqual(Array.from(records, item => item.id), [42, 41]);
    assert.equal(records[0].batteryVoltageV, 0);
    assert.equal(records[1].batteryVoltageV, null);
    assert.equal(records[1].stringKey, 'str1');
    assert.equal(requests.length, 2);
    for (const { method, params } of requests) {
        assert.equal(method, 'bms.monitoring.measurementHistory.list');
        assert.equal(params.limit, 500);
        for (const [key, value] of Object.entries(filters)) assert.equal(params[key], value);
    }
    assert.equal(requests[1].params.cursor, 'older');
});
test('Graph history rejects repeated cursors and later-page failures instead of returning a partial series', async () => {
    const repeating = client({ records: [sample], nextCursor: 'same' });
    await assert.rejects(repeating.api.listMeasurementHistorySeries({}), /did not advance/);
    assert.equal(repeating.requests.length, 2);
    const failed = client(index => {
        if (index === 1) return { records: [sample], nextCursor: 'older' };
        throw new BackendError('History unavailable');
    });
    await assert.rejects(failed.api.listMeasurementHistorySeries({}), /History unavailable/);
});
test('Graph history stops cancelled requests before fetching and rejects an old in-flight response', async () => {
    const cancelled = new AbortController();
    cancelled.abort();
    const beforeFetch = client({ records: [sample], nextCursor: null });
    await assert.rejects(beforeFetch.api.listMeasurementHistorySeries({}, cancelled.signal), /cancelled/);
    assert.equal(beforeFetch.requests.length, 0);

    const inFlight = new AbortController();
    let respond;
    const stale = client(() => new Promise(resolve => { respond = resolve; }));
    const pending = stale.api.listMeasurementHistorySeries({}, inFlight.signal);
    inFlight.abort();
    respond({ records: [sample], nextCursor: 'older' });
    await assert.rejects(pending, /cancelled/);
    assert.equal(stale.requests.length, 1);
});
test('Graph history accepts an empty filtered range without inventing points', async () => {
    const { api, requests } = client({ records: [], nextCursor: null });
    const records = await api.listMeasurementHistorySeries({ quality: 'INVALID' });
    assert.equal(records.length, 0);
    assert.equal(requests.length, 1);
});
test('Monthly and yearly summaries display backend values and counts with the requested statistic', async () => {
    const fields = client({}).api.MEASUREMENT_FIELDS;
    const row = {
        periodStart: '2026-10-31T17:00:00Z', periodLabel: '11/2026', stringKey: 'str1',
        values: Object.fromEntries(Array.from(fields, field => [field.key, null])),
        counts: Object.fromEntries(Array.from(fields, field => [field.key, 0]))
    };
    row.values.batteryVoltageV = 251.234;
    row.counts.batteryVoltageV = 37;
    row.values.batteryCurrentA = 0;
    row.counts.batteryCurrentA = 5;
    for (const [period, aggregation] of [['MONTH', 'AVERAGE'], ['YEAR', 'MAX']]) {
        const { api, requests } = client({ rows: [row], nextCursor: null });
        const result = await api.listMeasurementHistoryAggregates({ period, aggregation, stringKey: 'str1', quality: 'FRESH' });
        assert.equal(requests[0].method, 'bms.monitoring.measurementHistory.aggregate');
        assert.equal(requests[0].params.period, period);
        assert.equal(requests[0].params.aggregation, aggregation);
        assert.equal(requests[0].params.quality, 'FRESH');
        assert.equal(result.rows[0].values.batteryVoltageV, 251.234);
        assert.equal(result.rows[0].counts.batteryVoltageV, 37);
        assert.equal(result.rows[0].values.batteryCurrentA, 0);
        assert.equal(result.rows[0].values.ambientTemperatureC, null);
        assert.equal(result.rows[0].counts.ambientTemperatureC, 0);
    }
});
test('Aggregate series consumes every page, keeps separate strings and rejects stale or nonadvancing responses', async () => {
    const fields = client({}).api.MEASUREMENT_FIELDS;
    const row = {
        periodStart: '2026-10-31T17:00:00Z', periodLabel: '11/2026', stringKey: 'str1',
        values: Object.fromEntries(Array.from(fields, field => [field.key, 0])),
        counts: Object.fromEntries(Array.from(fields, field => [field.key, 1]))
    };
    const filters = { period: 'MONTH', aggregation: 'MAX', from: '2026-10-31T17:00:00Z' };
    const paged = client(index => index === 1
        ? { rows: [row], nextCursor: 'older' }
        : { rows: [row, { ...row, stringKey: 'str2' }], nextCursor: null });
    const rows = await paged.api.listMeasurementHistoryAggregateSeries(filters);
    assert.deepEqual(Array.from(rows, value => value.stringKey), ['str1', 'str2']);
    assert.equal(paged.requests[1].params.cursor, 'older');
    assert.equal(paged.requests[0].params.limit, 500);
    assert.equal(paged.requests[1].params.aggregation, 'MAX');
    const repeating = client({ rows: [row], nextCursor: 'same' });
    await assert.rejects(repeating.api.listMeasurementHistoryAggregateSeries(filters), /did not advance/);
    const controller = new AbortController();
    let respond;
    const stale = client(() => new Promise(resolve => { respond = resolve; }));
    const pending = stale.api.listMeasurementHistoryAggregateSeries(filters, controller.signal);
    controller.abort();
    respond({ rows: [row], nextCursor: 'older' });
    await assert.rejects(pending, /cancelled/);
    assert.equal(stale.requests.length, 1);
});
test('Invalid aggregate counts and malformed responses cannot become valid summaries', async () => {
    for (const response of [{}, { rows: [null] }, { rows: [{ periodStart: '2026-11-01', values: {}, counts: {} }] }]) {
        await assert.rejects(client(response).api.listMeasurementHistoryAggregates({ period: 'MONTH', aggregation: 'AVERAGE' }), BackendError);
    }
});
test('Calibration quality remains filterable without inventing a fresh measurement', async () => {
    const { api, requests } = client({ records: [{ ...sample, qualityCode: 'VALID' }], nextCursor: null });
    const result = await api.listMeasurementHistory({ quality: 'VALID' });
    assert.equal(result.records[0].qualityCode, 'VALID');
    assert.equal(requests[0].params.quality, 'VALID');
    assert.deepEqual(Array.from(api.MEASUREMENT_QUALITIES), ['FRESH', 'PARTIAL', 'VALID', 'STALE',
        'CONFIGURATION_MISMATCH', 'CURRENT_UNAVAILABLE', 'CELL_DATA_INCOMPLETE', 'INVALID']);
});
test('Detail uses the saved record and typed cell evidence, preserving missing values', async () => {
    const { api, requests } = client({ record: sample, cells: [{ cellIndex: 7, voltageV: 1.9, resistanceUohm: null,
        temperatureC: 0, socPct: null, sohPct: 76, qualityCode: 'FRESH' }] });
    const result = await api.getMeasurementHistory(42);
    assert.equal(requests[0].method, 'bms.monitoring.measurementHistory.get');
    assert.equal(requests[0].params.recordId, 42);
    assert.equal(result.cells[0].resistanceUohm, null);
    assert.equal(result.cells[0].temperatureC, 0);
});
test('History exposes actual availability and methods without inventing absent context', async () => {
    const context = { availabilityWarning: 'Cell SoH unavailable: no accepted baseline',
        socMethod: 'LEGACY_SUPPORTED_SOC', sohMethod: 'UNAVAILABLE' };
    const { api } = client({ record: { ...sample, ...context }, cells: [] });
    const detail = await api.getMeasurementHistory(42);
    for (const [key, value] of Object.entries(context)) assert.equal(detail.record[key], value);
    for (const value of [undefined, null, '', 0, false, { method: 'unknown' }]) {
        const { api: safeClient } = client({ records: [{ ...sample,
            availabilityWarning: value, socMethod: value, sohMethod: value }], nextCursor: null });
        const result = await safeClient.listMeasurementHistory();
        for (const key of Object.keys(context)) assert.equal(result.records[0][key], null);
    }
});
test('Policy save sends expectedVersion=0, server permissions and readback values remain authoritative', async () => {
    const policy = { lowCellDeviationFraction: .15, highCellDeviationFraction: .10, batteryVoltageLowV: 200, batteryVoltageHighV: 242,
        resistanceBaselineMultiplier: 1.25, cellTemperatureAboveAverageC: 4, cellTemperatureAboveAmbientC: 6,
        floatCurrentBaselineMultiplier: 3, chargeOvercurrentCapacityFraction: .2, lowSocPct: 70, highAmbientTemperatureC: 40, midpointImbalanceV: 2 };
    const { api, requests } = client({ stringKey: 'str1', version: 1, mode: 'CUSTOM', policy, editable: false, updatedAt: null, updatedBy: 'operator' });
    const saved = await api.saveAlarmPolicy({ stringKey: 'str1', expectedVersion: 0, mode: 'CUSTOM', policy });
    assert.equal(requests[0].method, 'bms.monitoring.alarmPolicy.save');
    assert.equal(requests[0].params.expectedVersion, 0);
    assert.equal(saved.editable, false);
    assert.equal(saved.policy.highCellDeviationFraction, .10);
    const conflict = new BackendError('ALARM_POLICY_VERSION_CONFLICT');
    await assert.rejects(client(conflict).api.saveAlarmPolicy({}), conflict);
});
test('Malformed policy cannot introduce zero defaults for absent fields', async () => {
    await assert.rejects(client({ stringKey: 'str1', version: 0, mode: 'DEFAULT', policy: {} }).api.getAlarmPolicy('str1'), BackendError);
});
test('Date filters explicitly use UTC+07:00 and reject reversed ranges', () => {
    const { api } = client({});
    const result = api.historyRange('2026-10-29T10:00', '2026-10-29T11:00');
    assert.equal(result.from, '2026-10-29T03:00:00.000Z');
    assert.equal(result.to, '2026-10-29T04:00:00.000Z');
    assert.throws(() => api.historyRange('2026-10-29T11:00', '2026-10-29T10:00'), /end time/);
});
test('Date and hour modes cover inclusive UTC+07:00 periods down to the final PostgreSQL microsecond', () => {
    const { api } = client({});
    const day = api.historyRange('2026-11-18', '2026-11-18', 'date');
    assert.equal(day.from, '2026-11-17T17:00:00.000Z');
    assert.equal(day.to, '2026-11-18T16:59:59.999999Z');
    const hour = api.historyRange('2026-11-18T09', '2026-11-18T09', 'hour');
    assert.equal(hour.from, '2026-11-18T02:00:00.000Z');
    assert.equal(hour.to, '2026-11-18T02:59:59.999999Z');
    const acrossMidnight = api.historyRange('2026-11-18T23', '2026-11-19T00', 'hour');
    assert.equal(acrossMidnight.from, '2026-11-18T16:00:00.000Z');
    assert.equal(acrossMidnight.to, '2026-11-18T17:59:59.999999Z');
});
test('Month and year modes include complete selected periods and leap-year February', () => {
    const { api } = client({});
    const month = api.historyRange('2024-02', '2024-02', 'month');
    assert.equal(month.from, '2024-01-31T17:00:00.000Z');
    assert.equal(month.to, '2024-02-29T16:59:59.999999Z');
    const years = api.historyRange('2025', '2026', 'year');
    assert.equal(years.from, '2024-12-31T17:00:00.000Z');
    assert.equal(years.to, '2026-12-31T16:59:59.999999Z');
    const oneYear = api.historyRange('2026', '2026', 'year');
    assert.equal(oneYear.from, '2025-12-31T17:00:00.000Z');
    assert.equal(oneYear.to, '2026-12-31T16:59:59.999999Z');
});
test('Period range conversion is independent of the browser timezone and preserves open bounds', () => {
    const previousTimezone = process.env.TZ;
    try {
        for (const timezone of ['UTC', 'America/New_York', 'Asia/Tokyo']) {
            process.env.TZ = timezone;
            const { api } = client({});
            assert.equal(api.historyRange('2026-11-18', '', 'date').from, '2026-11-17T17:00:00.000Z');
            assert.equal(api.historyRange('2026-11-18', '', 'date').to, undefined);
            assert.equal(api.historyRange('', '2026-11-18T09', 'hour').from, undefined);
            assert.equal(api.historyRange('', '2026-11-18T09', 'hour').to, '2026-11-18T02:59:59.999999Z');
            for (const precision of ['date', 'hour', 'month', 'year']) {
                const range = api.historyRange('', '', precision);
                assert.equal(range.from, undefined);
                assert.equal(range.to, undefined);
            }
        }
    } finally {
        if (previousTimezone === undefined) delete process.env.TZ;
        else process.env.TZ = previousTimezone;
    }
});
test('Period filters reject invalid calendar values and reversed bounds while retaining the minute contract', () => {
    const { api } = client({});
    for (const [from, to, precision] of [
        ['2026-02-30', '', 'date'], ['2026-11-18T24', '', 'hour'],
        ['2026-13', '', 'month'], ['0000', '', 'year'], ['2026.5', '', 'year'],
        ['2026-11-19', '2026-11-18', 'date'], ['2026-11-18T10', '2026-11-18T09', 'hour'],
        ['2026-12', '2026-11', 'month'], ['2027', '2026', 'year']
    ]) assert.throws(() => api.historyRange(from, to, precision));
    const minutes = api.historyRange('2026-11-18T09:15', '2026-11-18T10:25');
    assert.equal(minutes.from, '2026-11-18T02:15:00.000Z');
    assert.equal(minutes.to, '2026-11-18T03:25:00.000Z');
    assert.throws(() => api.historyRange('2026-11-18T09:15', '2026-11-18T09:15'), /end time/);
});
test('CSV export uses the typed authenticated RPC and the complete applied filters', async () => {
    const { api, requests } = client({ filename: 'section14.csv', contentType: 'text/csv', content: 'id,current\n42,-5.5\n' });
    const result = await api.exportMeasurementHistory({ stringKey: 'str2', from: '2026-10-29T03:00:00Z', quality: 'PARTIAL' });
    assert.equal(requests[0].method, 'bms.monitoring.measurementHistory.export');
    assert.equal(requests[0].params.quality, 'PARTIAL');
    assert.equal(result.content, 'id,current\n42,-5.5\n');
    await assert.rejects(client({ contentType: 'text/html', content: '<html>' }).api.exportMeasurementHistory({}), BackendError);
});
test('Full CSV export consumes bounded pages once and refuses a nonadvancing cursor', async () => {
    let blobParts, clicks = 0;
    const globals = {
        Blob: class { constructor(parts) { blobParts = parts; } },
        URL: { createObjectURL: () => 'blob:history', revokeObjectURL: () => {} },
        document: { createElement: () => ({ click: () => clicks++ }) },
        setTimeout: callback => callback()
    };
    const response = index => ({ filename: 'section14.csv', contentType: 'text/csv',
        content: `id,current\r\n${index},-5\r\n`, nextCursor: index === 1 ? 'after-1' : null });
    const { api, requests } = client(response, globals);
    await api.downloadMeasurementHistory({ stringKey: 'str1' });
    assert.equal(requests.length, 2);
    assert.equal(requests[1].params.cursor, 'after-1');
    assert.equal(requests[0].params.limit, 500);
    assert.equal(blobParts.join(''), 'id,current\r\n1,-5\r\n2,-5\r\n');
    assert.equal(clicks, 1);
    const repeating = client({ filename: 'section14.csv', contentType: 'text/csv', content: 'id\r\n1\r\n', nextCursor: 'same' }, globals);
    await assert.rejects(repeating.api.downloadMeasurementHistory({}), /did not advance/);
    assert.equal(clicks, 1);
});
test('Summary CSV forwards the backend period and statistic on every export page', async () => {
    const { api, requests } = client(index => ({ filename: 'summary.csv', contentType: 'text/csv',
        content: 'period,value\r\n11/2026,250\r\n', nextCursor: index === 1 ? 'older' : null }), {
        Blob: class {}, URL: { createObjectURL: () => 'blob:summary', revokeObjectURL() {} },
        document: { createElement: () => ({ click() {} }) }, setTimeout: callback => callback()
    });
    await api.downloadMeasurementHistory({ period: 'MONTH', aggregation: 'AVERAGE', quality: 'FRESH' });
    assert.equal(requests.length, 2);
    for (const { method, params } of requests) {
        assert.equal(method, 'bms.monitoring.measurementHistory.export');
        assert.equal(params.period, 'MONTH');
        assert.equal(params.aggregation, 'AVERAGE');
        assert.equal(params.quality, 'FRESH');
    }
});
test('Curve cache follows business ownership and active selection even when a result is selected again', () => {
    const source = readFileSync(new URL('../src/lib/services/calibration-curve.ts', import.meta.url), 'utf8');
    const { outputText } = ts.transpileModule(source, { compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS } });
    const exports = {};
    runInNewContext(outputText, { exports });
    const curve = { calibrationEventId: 4, calibrationProcessId: 12, processAttemptNumber: 0,
        publishedAt: '2026-10-29T03:00:00Z', selectedAt: '2026-10-29T04:00:00Z' };
    assert.equal(exports.sameCalibrationCurve({ ...curve }, curve), true);
    for (const replacement of [{ calibrationEventId: 5 }, { calibrationProcessId: 13 }, { processAttemptNumber: 1 },
        { publishedAt: '2026-10-29T05:00:00Z' }, { selectedAt: '2026-10-29T06:00:00Z' }]) {
        assert.equal(exports.sameCalibrationCurve({ ...curve, ...replacement }, curve), false);
    }
    assert.equal(exports.sameCalibrationCurve(curve, null), false);
});

test('History detail reads the settings supplied for the saved observation', async () => {
    const { api, requests } = client({ record: sample, cells: [],
        usedConfig: { rated_resistance_uohm: 500, float_voltage: 2.25, display_name: 'String 2' } });
    const detail = await api.getMeasurementHistory(42);
    assert.equal(detail.usedConfig.rated_resistance_uohm, 500);
    assert.equal(detail.usedConfig.float_voltage, 2.25);
    assert.equal(detail.usedConfig.display_name, 'String 2');
    assert.equal(requests.length, 1);
    assert.equal(requests[0].method, 'bms.monitoring.measurementHistory.get');
    const legacy = await client({ record: sample, cells: [] }).api.getMeasurementHistory(42);
    assert.equal(Object.keys(legacy.usedConfig).length, 0);
});

test('Calendar dropdowns contain ten years and roll over at midnight UTC+07', () => {
    const { api } = client({});
    assert.deepEqual(Array.from(api.historyCalendarYears(new Date('2026-12-31T16:59:59Z'))),
        [2026, 2025, 2024, 2023, 2022, 2021, 2020, 2019, 2018, 2017]);
    assert.deepEqual(Array.from(api.historyCalendarYears(new Date('2026-12-31T17:00:00Z'))),
        [2027, 2026, 2025, 2024, 2023, 2022, 2021, 2020, 2019, 2018]);
    assert.throws(() => api.historyCalendarYears(new Date('invalid')), /Invalid current time/);
});
