import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { runInNewContext } from 'node:vm';
import ts from 'typescript';

const source = readFileSync(new URL('../src/lib/services/bms-alarm-processor.ts', import.meta.url), 'utf8');
const { outputText } = ts.transpileModule(source, {
    compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS }
});
class BackendError extends Error {}

function client(reply) {
    const requests = [];
    const api = {};
    const bmsRpc = async (method, params) => {
        requests.push({ method, params });
        if (reply instanceof Error) throw reply;
        return reply;
    };
    runInNewContext(outputText, { exports: api, require: () => ({ BmsBackendError: BackendError, bmsRpc }) });
    return { api, requests };
}

const settings = {
    enabled: true,
    pollSeconds: 1,
    clearSamples: 1,
    lowCellVoltageClearHysteresisPct: 0,
    highCellVoltageClearHysteresisPct: 4.5,
    batteryVoltageLowClearHysteresisV: 0,
    batteryVoltageHighClearHysteresisV: 2,
    cellResistanceClearHysteresisPct: 0,
    cellTemperatureClearHysteresisC: 0,
    floatChargeOvercurrentClearHysteresisPct: 0,
    chargeOvercurrentClearHysteresisPct: 0,
    lowSocClearHysteresisPercentagePoints: 0,
    highAmbientTemperatureClearHysteresisC: 0,
    midpointVoltageClearHysteresisV: 0
};
const running = {
    ...settings, debugLoggingEnabled: false, applied: true, running: true,
    databaseAvailable: true, providerCount: 2
};

test('processor readback keeps numeric units and pending runtime state without substituting defaults', async () => {
    const { api, requests } = client({ ...running, applied: false, running: false, providerCount: 0, databaseAvailable: false });
    const state = await api.getAlarmProcessor();
    assert.equal(requests[0].method, 'bms.monitoring.alarmProcessor.get');
    assert.equal(state.applied, false);
    assert.equal(state.running, false);
    assert.equal(state.providerCount, 0);
    assert.equal(state.databaseAvailable, false);
    assert.equal(state.debugLoggingEnabled, false);
    assert.equal(state.lowCellVoltageClearHysteresisPct, 0);
    assert.equal(state.highCellVoltageClearHysteresisPct, 4.5);
    assert.equal(state.batteryVoltageHighClearHysteresisV, 2);
    assert.equal(api.ALARM_RECOVERY_MARGINS.length, 11);
});

test('saving recovery settings and toggling logging target separate RPCs and keep authoritative state', async () => {
    const { api, requests } = client(running);
    const submitted = { ...settings, clearSamples: 2 };
    assert.equal((await api.updateAlarmProcessor(submitted)).clearSamples, 1);
    assert.equal(requests[0].method, 'bms.monitoring.alarmProcessor.update');
    assert.deepEqual(Object.keys(requests[0].params), ['settings']);
    assert.equal(requests[0].params.settings, submitted);
    assert.equal((await api.setAlarmProcessorDebugLogging(true)).debugLoggingEnabled, false);
    assert.equal(requests[1].method, 'bms.monitoring.alarmProcessor.setDebugLogging');
    assert.deepEqual(Object.keys(requests[1].params), ['enabled']);
    assert.equal(requests[1].params.enabled, true);
});

test('missing fields, invalid values, and failed requests cannot imply the processor or log is off', async () => {
    for (const response of [
        null, {}, { ...running, applied: undefined }, { ...running, debugLoggingEnabled: 'false' },
        { ...running, clearSamples: 0 }, { ...running, pollSeconds: 1.5 },
        { ...running, cellTemperatureClearHysteresisC: -1 }, { ...running, providerCount: NaN }
    ]) {
        await assert.rejects(client(response).api.getAlarmProcessor(), BackendError);
    }
    await assert.rejects(client(new BackendError('permission denied')).api.setAlarmProcessorDebugLogging(false), /permission denied/);
});
