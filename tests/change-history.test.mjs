import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { runInNewContext } from 'node:vm';
import ts from 'typescript';

const input = readFileSync(new URL('../src/lib/services/bms-change-history.ts', import.meta.url), 'utf8');
const { outputText } = ts.transpileModule(input, {
    compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS }
});

function client(response) {
    const requests = [], exports = {};
    runInNewContext(outputText, {
        exports, require: () => ({ bmsRpc: async (method, params) => {
            requests.push({ method, ...params });
            if (response instanceof Error) throw response;
            return response;
        } })
    });
    return { api: exports, requests };
}

const entry = {
    actionId: '42', recordedAt: '2026-11-26T08:00:00Z', actorName: 'Test admin',
    changes: { 'asset.model': { old: 'Model A', new: 'Model B' } }
};

test('Asset and Alarm history request only the selected audit scope', async () => {
    const { api, requests } = client({ entries: [] });
    await api.listBmsChangeHistory({ kind: 'asset' });
    await api.listBmsChangeHistory({ kind: 'asset', stringIndex: 2 });
    await api.listBmsChangeHistory({ kind: 'alarm', stringKey: 'str3' });
    assert.deepEqual(requests, [
        { method: 'bms.assets.changes.list' },
        { method: 'bms.assets.changes.list', stringIndex: 2 },
        { method: 'bms.monitoring.alarmPolicy.changes.list', stringKey: 'str3' }
    ]);
});

test('Audit report preserves backend field values and only displays the recorded changes', async () => {
    const clearing = { ...entry, actionId: '43', actorName: null, changes: { 'asset.test_ir': { old: 0, new: null } } };
    const { api } = client({ entries: [clearing, entry] });
    const history = await api.listBmsChangeHistory({ kind: 'asset', stringIndex: 1 });
    assert.deepEqual(history, [clearing, entry]);
    assert.deepEqual(Object.keys(history[1].changes), ['asset.model']);
    assert.equal(api.changeFieldLabel('asset.model'), 'Asset model');
    assert.equal(api.changeFieldLabel('alarm.float_current_baseline_multiplier'), 'Float current baseline multiplier');
});

test('Malformed audit payloads surface an error instead of an empty history', async () => {
    for (const response of [null, {}, { entries: [null] }, { entries: [{ ...entry, changes: {} }] },
        { entries: [{ ...entry, changes: { 'asset.model': { old: 'Model A' } } }] }]) {
        await assert.rejects(client(response).api.listBmsChangeHistory({ kind: 'asset' }), /invalid change history/);
    }
    await assert.rejects(client(new Error('History unavailable')).api.listBmsChangeHistory({ kind: 'asset' }), /unavailable/);
});
