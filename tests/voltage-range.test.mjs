import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { runInNewContext } from 'node:vm';
import ts from 'typescript';

function compile(path, require = () => ({}), globals = {}) {
    const exports = {};
    runInNewContext(ts.transpileModule(readFileSync(new URL(path, import.meta.url), 'utf8'), {
        compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 }
    }).outputText, { exports, require, ...globals });
    return exports;
}
const policy = compile('../src/lib/services/voltage-range.ts');
test('string defaults retain zero; invalid supplied tolerances fail', () => {
    assert.equal(policy.stringVoltageTolerance(undefined), 0.1);
    assert.equal(policy.stringVoltageTolerance(0), 0);
    for (const value of [null, -0.1, NaN, Infinity, '0.1']) assert.throws(() => policy.stringVoltageTolerance(value));
});
test('center and tolerance must leave a finite positive lower bound', () => {
    for (const values of [[0, 0], [NaN, .1], [2.3, Infinity], [2.3, -.1], [2.3, 2.3], [2.3, 3]]) {
        assert.ok(policy.voltageRangeError(...values));
    }
    assert.equal(policy.voltageRangeError(2.3, 0), null);
    assert.equal(policy.voltageRangeError(2.45, .1), null);
});
test('old event V/string is never reinterpreted as a per-cell tolerance', () => {
    for (const configuration of [{ floatVoltageToleranceV: 1 }, { floatVoltageTolerancePerCellV: null, boostVoltageTolerancePerCellV: null }]) {
        assert.equal(policy.eventVoltageMode(configuration), 'LEGACY');
        assert.equal(policy.eventVoltageTolerance(configuration, 'float'), null);
    }
    for (const configuration of [{ floatVoltageTolerancePerCellV: .1 }, { floatVoltageTolerancePerCellV: .1, boostVoltageTolerancePerCellV: -1 }]) {
        assert.equal(policy.eventVoltageMode(configuration), 'UNAVAILABLE');
        assert.equal(policy.eventVoltageTolerance(configuration, 'boost'), null);
    }
});
test('new range scales the half-width by cell count; compensation shifts only its center', () => {
    const configuration = { floatVoltageToleranceV: 1, floatVoltageTolerancePerCellV: .1, boostVoltageTolerancePerCellV: .1 };
    assert.equal(policy.eventVoltageMode(configuration), 'RANGE');
    assert.equal(policy.eventVoltageTolerance(configuration, 'float'), .1);
    assert.equal(policy.voltageRangeText(2.3, .1), '2.200–2.400 V/cell');
    assert.equal(policy.voltageRangeText(2.45, .1), '2.350–2.550 V/cell');
    assert.equal(policy.stringVoltageRangeText(2.3 * 110, 110, .1), '242.00–264.00 V/string');
    assert.equal(policy.stringVoltageRangeText((2.45 - .005 * (33 - 25)) * 110, 110, .1), '254.10–276.10 V/string');
    assert.equal(policy.stringVoltageRangeText(null, 110, .1), '—');
});
function fixture() {
    const requests = [];
    class Socket {
        static CONNECTING = 0; static OPEN = 1; readyState = 1;
        constructor() { queueMicrotask(() => this.onopen()); }
        send(value) { requests.push({ socket: this, ...JSON.parse(value) }); }
    }
    const api = compile('../src/lib/services/bms-api.ts', name => name === '$app/environment' ? { browser: true }
        : name.endsWith('/voltage-range') ? policy : name.endsWith('/backend-settings') ? { bmsWebSocketUrl: () => 'ws://test/' } : {}, {
        WebSocket: Socket, sessionStorage: { getItem: () => 'test-session' }, setTimeout, clearTimeout, crypto: globalThis.crypto
    });
    return { api, requests, respond: (request, result) => request.socket.onmessage({ data: JSON.stringify({ id: request.id, result }) }) };
}
const ready = () => new Promise(resolve => setImmediate(resolve));
for (const operation of ['create', 'update']) {
    test(`${operation} string RPC round trips independent nominal voltages and voltage tolerances`, async () => {
        const f = fixture();
        const form = { stringIndex: 1, stringName: 'String 1', cellQty: 110, floatVoltage: 2.3, boostVoltage: 2.45,
            floatVoltageToleranceV: .125, boostVoltageToleranceV: .075, nominalCellVoltageV: 1.2, ratedVoltageV: 110,
            ratedCapacity: 125 };
        const result = operation === 'create' ? f.api.createBmsString(form) : f.api.updateBmsString(1, form);
        await ready();
        const request = f.requests[0];
        assert.equal(request.method, `bms.strings.${operation}`);
        assert.equal(request.params.floatVoltageToleranceV, .125);
        assert.equal(request.params.boostVoltageToleranceV, .075);
        assert.equal(request.params.nominalCellVoltageV, 1.2);
        assert.equal(request.params.ratedVoltageV, 110);
        assert.equal('chargeCurrentLimitA' in request.params, false);
        f.respond(request, { ...form, chargeCurrentLimitA: 12.5 });
        const readback = await result;
        assert.equal(readback.floatVoltageToleranceV, .125);
        assert.equal(readback.boostVoltageToleranceV, .075);
        assert.equal(readback.nominalCellVoltageV, 1.2);
        assert.equal(readback.ratedVoltageV, 110);
        assert.equal(readback.chargeCurrentLimitA, 12.5);
    });
}
test('string RPC preserves null nominal voltages on existing versions', async () => {
    const f = fixture();
    const result = f.api.listBmsStrings();
    await ready();
    f.respond(f.requests[0], { strings: [
        { stringIndex: 1, cellQty: 110, nominalCellVoltageV: null, ratedVoltageV: null },
        { stringIndex: 2, cellQty: 55 }
    ] });
    for (const item of await result) {
        assert.equal(item.nominalCellVoltageV, null);
        assert.equal(item.ratedVoltageV, null);
    }
});
test('event RPC preserves nullable legacy and frozen new per-cell configuration', async () => {
    const f = fixture();
    for (const configuration of [{ floatVoltageToleranceV: 1, floatVoltageTolerancePerCellV: null, boostVoltageTolerancePerCellV: null },
        { floatVoltageToleranceV: 1, floatVoltageTolerancePerCellV: .125, boostVoltageTolerancePerCellV: .075 }]) {
        const pending = f.api.getCalibrationEvent(12); await ready();
        f.respond(f.requests.at(-1), { calibrationEventId: 12, configuration });
        const detail = await pending;
        assert.equal(JSON.stringify(detail.configuration), JSON.stringify(configuration));
        assert.equal(policy.eventVoltageMode(detail.configuration), configuration.floatVoltageTolerancePerCellV === null ? 'LEGACY' : 'RANGE');
    }
});
