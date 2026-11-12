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
