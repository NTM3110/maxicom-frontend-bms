import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import ts from 'typescript';
function compile(path, require = () => ({}), globals = {}) {
    const source = readFileSync(new URL(path, import.meta.url), 'utf8');
    const exports = {};
    const { outputText } = ts.transpileModule(source, { compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS } });
    runInNewContext(outputText, { exports, require, ...globals });
    return exports;
}
const limits = compile('../src/lib/services/bms-string-limits.ts');
const modules = compile('../src/lib/services/bms-alarm-modules.ts', name => name.endsWith('/bms-string-limits') ? limits : {});
test('module lists compact 110 modules without losing exact membership or mutating backend input', () => {
    const input = [5, 3, 2, 1, 3, 10, 11];
    assert.equal(modules.moduleRanges(input), '1–3, 5, 10–11');
    assert.deepEqual(input, [5, 3, 2, 1, 3, 10, 11]);
    assert.equal(modules.moduleRanges(Array.from({ length: 110 }, (_, i) => i + 1)), '1–110');
    assert.deepEqual(Array.from(modules.decodeModuleIndices([0, -1, 301, '2', 1.5, NaN, 2, 1, 2, 168, 205, 300])), [1, 2, 168, 205, 300]);
});
test('legacy per-cell occurrence remains readable when backend lists are missing', () => {
    assert.deepEqual(Array.from(modules.occurrenceModuleIndices({ cellIndex: 31 })), [31]);
    assert.deepEqual(Array.from(modules.occurrenceModuleIndices({ cellIndex: null })), []);
    assert.deepEqual(Array.from(modules.occurrenceModuleIndices({ cellIndex: null, affectedCellIndices: [17, 16] })), [16, 17]);
});
function fixture() {
    const requests = [];
    class Socket {
        static CONNECTING = 0; static OPEN = 1; readyState = 1;
        constructor() { queueMicrotask(() => this.onopen()); }
        send(value) { requests.push({ socket: this, ...JSON.parse(value) }); }
    }
    const api = compile('../src/lib/services/bms-api.ts', name => name === '$app/environment' ? { browser: true }
        : name.endsWith('/bms-alarm-modules') ? modules : name.endsWith('/backend-settings') ? { bmsWebSocketUrl: () => 'ws://test/' } : {}, {
        WebSocket: Socket, sessionStorage: { getItem: () => 'test-session' }, setTimeout, clearTimeout, crypto: globalThis.crypto
    });
    return { api, requests, respond: (request, result) => request.socket.onmessage({ data: JSON.stringify({ id: request.id, result }) }) };
}
test('typed alarm RPC preserves union, raise, latest and transition membership separately with legacy compatibility', async () => {
    const f = fixture();
    const result = f.api.listBmsMonitoringAlarmPage({ includeCleared: true, cellIndex: 17 });
    await new Promise(resolve => setImmediate(resolve));
    assert.equal(f.requests[0].params.cellIndex, 17);
    f.respond(f.requests[0], { alarms: [{ id: 1, alarm: 'SENSOR_MODULE_FAILURE', subjectKey: 'STRING',
        affectedCellIndices: [17, 16, 17], currentAffectedCellIndices: [], triggerAffectedCellIndices: [16],
        transitions: [{ id: 1, type: 'RAISED', affectedCellIndices: [16] }, { id: 2, type: 'UPDATED', affectedCellIndices: [17] }] },
        { id: 2, cellIndex: 31, alarm: 'SENSOR_MODULE_FAILURE', subjectKey: 'CELL_31', transitions: [{ id: 3 }] }] });
    const { alarms } = await result;
    const [batch, legacy] = alarms;
    assert.deepEqual(Array.from(batch.affectedCellIndices), [16, 17]);
    assert.deepEqual(Array.from(batch.currentAffectedCellIndices), []);
    assert.deepEqual(Array.from(batch.triggerAffectedCellIndices), [16]);
    assert.deepEqual(Array.from(batch.transitions[1].affectedCellIndices), [17]);
    assert.deepEqual(Array.from(legacy.affectedCellIndices), []);
    assert.deepEqual(Array.from(modules.occurrenceModuleIndices(legacy)), [31]);
    assert.deepEqual(Array.from(legacy.transitions[0].affectedCellIndices), []);
});

test('clear-history RPC confirms global physical deletion and returns three server deletion counts', async () => {
    const f = fixture();
    const result = f.api.clearBmsAlarmHistory();
    await new Promise(resolve => setImmediate(resolve));
    assert.equal(f.requests.length, 1);
    assert.equal(f.requests[0].method, 'bms.monitoring.alarms.clearHistory');
    assert.equal(f.requests[0].params.confirm, true);
    assert.deepEqual(Object.keys(f.requests[0].params).sort(), ['confirm', 'token']);
    f.respond(f.requests[0], { deletedCount: 25, deletedTransitionCount: 75, deletedEmailCount: 3 });
    const value = await result;
    assert.equal(value.deletedCount, 25);
    assert.equal(value.deletedTransitionCount, 75);
    assert.equal(value.deletedEmailCount, 3);
    assert.deepEqual(Object.keys(value).sort(), ['deletedCount', 'deletedEmailCount', 'deletedTransitionCount']);
});

test('alarm history decodes distinct raise and condition-clear threshold evidence', async () => {
    const f = fixture();
    const result = f.api.listBmsMonitoringAlarmPage({ includeCleared: true });
    await new Promise(resolve => setImmediate(resolve));
    f.respond(f.requests[0], { alarms: [
        { id: 1, alarm: 'BATTERY_VOLTAGE_HIGH', unit: 'V', triggerObservedValue: 240.8,
            triggerThresholdValue: 210, transitions: [
                { id: 1, type: 'RAISED', observedValue: 240.8, thresholdValue: 210 },
                { id: 2, type: 'CONDITION_CLEARED', observedValue: 240.8, thresholdValue: 242 }
            ] },
        { id: 2, alarm: 'BATTERY_VOLTAGE_HIGH', triggerThresholdValue: 210, transitions: [
            { id: 3, type: 'CONDITION_CLEARED' }
        ] }
    ] });
    const { alarms: [current, legacy] } = await result;
    assert.equal(current.triggerObservedValue, 240.8);
    assert.equal(current.triggerThresholdValue, 210);
    assert.equal(current.transitions[1].type, 'CONDITION_CLEARED');
    assert.equal(current.transitions[1].thresholdValue, 242);
    assert.equal(current.transitions[1].observedValue, 240.8);
    assert.equal(legacy.transitions[0].thresholdValue, null);
});

test('monitoring telemetry exposes a valid live IR reference when supplied by the backend', async () => {
    for (const [raw, expected] of [[165.5, 165.5], [undefined, null], ['165.5', null], [0, null]]) {
        const f = fixture();
        const result = f.api.getBmsStringTelemetry(1);
        await new Promise(resolve => setImmediate(resolve));
        assert.equal(f.requests[0].method, 'bms.strings.getData');
        f.respond(f.requests[0], { monitoring: { stringKey: 'str1', liveResistanceAlarmReferenceUohm: raw } });
        assert.equal((await result).monitoring.liveResistanceAlarmReferenceUohm, expected);
    }
});

test('live telemetry keeps the signed offset-adjusted TC current separate from normalized current', async () => {
    for (const [tcCurrentA, stringCurrent, snapshotStale, expected] of [
        [0.4, -0.4, false, 0.4], [-0.1, 0.1, false, -0.1], [0, 0, false, 0],
        [undefined, -0.4, false, null], [null, -0.4, false, null], ['0.4', -0.4, false, null],
        [false, -0.4, false, null], [0.4, -0.4, true, null]
    ]) {
        const f = fixture();
        const result = f.api.getBmsStringTelemetry(1);
        await new Promise(resolve => setImmediate(resolve));
        assert.equal(f.requests[0].method, 'bms.strings.getData');
        f.respond(f.requests[0], {
            stringData: { tcCurrentA, stringCurrent },
            calculationStatus: { snapshotStale }
        });
        const { summary } = await result;
        assert.equal(summary.tcCurrentA, expected);
        assert.equal(summary.stringCurrent, snapshotStale ? null : stringCurrent);
    }
});

test('zero deletion counts are a valid confirmed no-op', async () => {
    const f = fixture();
    const result = f.api.clearBmsAlarmHistory();
    await new Promise(resolve => setImmediate(resolve));
    f.respond(f.requests[0], { deletedCount: 0, deletedTransitionCount: 0, deletedEmailCount: 0 });
    const value = await result;
    assert.equal(value.deletedCount, 0);
    assert.equal(value.deletedTransitionCount, 0);
    assert.equal(value.deletedEmailCount, 0);
});

test('live telemetry preserves available dashboard measurements and hides stale or missing values', async () => {
    const fields = ['batteryPowerW', 'remainingDischargeHours', 'averageCellSohPct', 'minimumCellSohPct'];
    for (const [stringData, snapshotStale, expected] of [
        [{ batteryPowerW: -362, remainingDischargeHours: 0,
            averageCellSohPct: 91.5, minimumCellSohPct: 84.2 }, false, [-362, 0, 91.5, 84.2]],
        [{}, false, [null, null, null, null]],
        [{ batteryPowerW: -362, remainingDischargeHours: 2.75,
            averageCellSohPct: 91.5, minimumCellSohPct: 84.2 }, true, [null, null, null, null]]
    ]) {
        const f = fixture();
        const result = f.api.getBmsStringTelemetry(1);
        await new Promise(resolve => setImmediate(resolve));
        f.respond(f.requests[0], { stringData, calculationStatus: { snapshotStale } });
        const { summary } = await result;
        assert.deepEqual(fields.map(field => summary[field]), expected);
    }
});

test('old view-reset payloads and invalid deletion counts cannot masquerade as successful physical deletion', async () => {
    for (const response of [{}, { clearedCount: 25, cutoffAt: '2026-11-18T06:00:00Z' },
        { deletedCount: 25 }, { deletedCount: -1, deletedTransitionCount: 0, deletedEmailCount: 0 },
        { deletedCount: 1, deletedTransitionCount: 1.5, deletedEmailCount: 0 },
        { deletedCount: 1, deletedTransitionCount: 3, deletedEmailCount: '1' }]) {
        const f = fixture();
        const request = f.api.clearBmsAlarmHistory();
        await new Promise(resolve => setImmediate(resolve));
        f.respond(f.requests[0], response);
        await assert.rejects(request, /invalid alarm history deletion result/);
    }
});
