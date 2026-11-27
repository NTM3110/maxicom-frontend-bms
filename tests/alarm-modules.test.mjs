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
const modules = compile('../src/lib/services/bms-alarm-modules.ts');
test('module lists compact 110 modules without losing exact membership or mutating backend input', () => {
    const input = [5, 3, 2, 1, 3, 10, 11];
    assert.equal(modules.moduleRanges(input), '1–3, 5, 10–11');
    assert.deepEqual(input, [5, 3, 2, 1, 3, 10, 11]);
    assert.equal(modules.moduleRanges(Array.from({ length: 110 }, (_, i) => i + 1)), '1–110');
    assert.deepEqual(Array.from(modules.decodeModuleIndices([0, -1, 201, '2', 1.5, NaN, 2, 1, 2, 111, 200])), [1, 2, 111, 200]);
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
