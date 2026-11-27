import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { runInNewContext } from 'node:vm';
import ts from 'typescript';

const read = path => readFileSync(new URL(path, import.meta.url), 'utf8');
const compile = source => ts.transpileModule(source, { compilerOptions: {
    module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022
} }).outputText;
const plain = value => JSON.parse(JSON.stringify(value));
function envelope({ mode = 'AUTO', enabled = true, connection = 'ONLINE' } = {}) {
    return {
        config: { version: 3, enabled, portName: '/dev/ttyS9', baudRate: 9600, dataBits: 8,
            parity: 'NONE', stopBits: 'ONE', unitId: 254, slots: [
                { stringKey: 'str1', dataAlarmTypes: ['LOW_SOC'] }, { stringKey: 'str2', dataAlarmTypes: [] }
            ] },
        status: { mode, modeVersion: 7, connection, sourceReady: true, lastReadAt: null, lastError: null, connectionTest: null,
            inputs: [1, 2, 3, 4].map(channel => ({ channel, value: channel === 1 ? null : channel === 2 })),
            outputs: [1, 2, 3, 4].map(channel => ({ channel, stringKey: channel < 3 ? 'str1' : 'str2',
                kind: channel % 2 ? 'DATA_ALARM' : 'SENSOR_MODULE_FAILURE', actual: false, desired: true,
                confirmed: false, pending: false, sourceState: 'ACTIVE', activeAlarms: ['LOW_SOC'] })) },
        ports: ['/dev/ttyS1', '/dev/ttyS7', '/dev/ttyS9'].map((portName, index) => ({
            portName, displayName: `PORT${index + 1}`, available: true, selected: index === 2, ownerIds: [], reason: null
        })),
        strings: [{ stringKey: 'str1', alias: 'String 1' }, { stringKey: 'str2', alias: 'String 2' }], dataAlarmTypes: ['LOW_SOC']
    };
}
function diagnostic(status = 'RUNNING') {
    return { runId: 'test-run-1', configVersion: 3, status, startedAt: '2026-11-19T02:00:00Z',
        finishedAt: status === 'RUNNING' ? null : '2026-11-19T02:00:03Z',
        log: [{ timestamp: '2026-11-19T02:00:00Z', step: 'FC01', message: 'Reading four relay states' },
            ...(status === 'FAILED' ? [{ timestamp: '2026-11-19T02:00:03Z', step: 'FC01',
                message: 'ModbusIOException: port /dev/ttyS9: Resource busy <device>' }] : [])] };
}
function clientFixture() {
    const exports = {}, calls = [];
    let response = envelope(), failure;
    class BackendError extends Error {}
    runInNewContext(compile(read('../src/lib/services/bms-io-module.ts')), { exports, require: () => ({
        BmsBackendError: BackendError,
        bmsRpc: async (method, params) => { calls.push({ method, params }); if (failure) throw failure; return response; }
    }) });
    return { client: exports, calls, respond: value => response = value, fail: value => failure = value };
}

test('decoder preserves unknown and false bits, desired differs from actual, and version fences', async () => {
    const f = clientFixture(), value = await f.client.getIoModule();
    assert.equal(value.config.unitId, 254); assert.equal(value.status.modeVersion, 7);
    assert.equal(value.config.portName, value.ports[2].portName);
    assert.deepEqual(plain(value.ports.map(port => port.displayName)), ['PORT1', 'PORT2', 'PORT3']);
    assert.equal(value.ports[2].selected, true);
    assert.equal(value.status.inputs[0].value, null); assert.equal(value.status.inputs[2].value, false);
    assert.equal(value.status.outputs[0].actual, false); assert.equal(value.status.outputs[0].desired, true);
    assert.equal(value.status.outputs[0].confirmed, false);
});
test('malformed readback and unknown mode fail rather than manufacturing OFF', () => {
    const f = clientFixture();
    for (const change of [value => delete value.status.inputs[0].value,
        value => value.status.outputs.pop(), value => value.status.inputs[1].channel = 1,
        value => value.status.mode = 'UNSUPPORTED', value => value.status.outputs[0].actual = 0,
        value => value.config.slots.pop()]) {
        const value = envelope(); change(value);
        assert.throws(() => f.client.decodeIoEnvelope(value), /invalid I\/O Module/);
    }
});
test('disabled I/O shows the actual canonical port format while enabled I/O requires its supported format', () => {
    const f = clientFixture(), value = envelope({ enabled: false });
    Object.assign(value.config, { baudRate: 115200, dataBits: 7, parity: 'MARK', stopBits: 'ONE_POINT_FIVE' });
    const result = f.client.decodeIoEnvelope(value);
    assert.equal(result.config.baudRate, 115200); assert.equal(result.config.dataBits, 7);
    assert.equal(result.config.parity, 'MARK'); assert.equal(result.config.stopBits, 'ONE_POINT_FIVE');
    value.config.enabled = true;
    assert.throws(() => f.client.decodeIoEnvelope(value), /invalid I\/O Module/);
    value.config.enabled = false; value.config.parity = 'UNKNOWN';
    assert.throws(() => f.client.decodeIoEnvelope(value), /invalid I\/O Module/);
});
test('save, mode and relay requests carry exact versions and never retry a failed mutation', async () => {
    const f = clientFixture(), config = envelope().config;
    await f.client.saveIoModule(config);
    assert.equal(f.calls[0].method, 'bms.ioModule.save');
    assert.equal(f.calls[0].params.expectedVersion, 3); assert.equal(f.calls[0].params.config.version, undefined);
    assert.equal(f.calls[0].params.config.unitId, 254);
    await f.client.setIoMode('MANUAL_TEST', 7);
    assert.deepEqual(plain(f.calls[1]), { method: 'bms.ioModule.setMode', params: { mode: 'MANUAL_TEST', expectedModeVersion: 7 } });
    f.respond({ ...envelope({ mode: 'MANUAL_TEST' }), accepted: true });
    await f.client.setIoOutput(2, false, 8);
    assert.deepEqual(plain(f.calls[2]), { method: 'bms.ioModule.setOutput', params: { channel: 2, value: false, expectedModeVersion: 8 } });
    f.fail(new Error('Request timed out'));
    await assert.rejects(f.client.setIoOutput(2, false, 8), /timed out/);
    assert.equal(f.calls.length, 4);
});
test('relay response needs accepted true and still retains unconfirmed readback', async () => {
    const f = clientFixture();
    await assert.rejects(f.client.setIoOutput(1, true, 7), /not accepted/);
    f.respond({ ...envelope(), accepted: true });
    assert.equal((await f.client.setIoOutput(1, true, 7)).status.outputs[0].confirmed, false);
});
test('atomic Save carries configuration and mode versions and accepts the backend MANUAL source state', async () => {
    const f = clientFixture(), value = envelope({ mode: 'MANUAL_TEST' });
    value.status.outputs.forEach(output => { output.sourceState = 'MANUAL'; output.activeAlarms = []; });
    f.respond(value);
    const result = await f.client.saveIoModule(value.config, 'MANUAL_TEST', 7);
    assert.deepEqual(plain(f.calls[0]), plain({ method: 'bms.ioModule.save', params: {
        expectedVersion: 3, config: { ...value.config, version: undefined }, mode: 'MANUAL_TEST', expectedModeVersion: 7
    } }));
    assert.equal(result.status.mode, 'MANUAL_TEST');
    assert.equal(result.status.outputs[0].sourceState, 'MANUAL');
    assert.deepEqual(plain(result.status.outputs[0].activeAlarms), []);
});
test('connection diagnostic decoding retains exact backend results and tolerates an older backend without diagnostics', () => {
    const f = clientFixture(), value = envelope();
    delete value.status.connectionTest;
    assert.equal(f.client.decodeIoEnvelope(value).status.connectionTest, null);
    for (const status of ['RUNNING', 'PASSED', 'FAILED']) {
        value.status.connectionTest = diagnostic(status);
        const result = f.client.decodeIoEnvelope(value);
        assert.deepEqual(plain(result.status.connectionTest), value.status.connectionTest);
        // A passed diagnostic never manufactures a relay state or a connection state.
        assert.equal(result.status.outputs[0].actual, false);
        assert.equal(result.status.outputs[0].confirmed, false);
    }
    for (const change of [test => test.status = 'CONNECTED', test => test.configVersion = -1,
        test => delete test.finishedAt, test => test.log[0].message = { error: 'not text' },
        test => test.log = null]) {
        value.status.connectionTest = diagnostic(); change(value.status.connectionTest);
        assert.throws(() => f.client.decodeIoEnvelope(value), /invalid I\/O Module/);
    }
});
test('connection test RPC uses the saved configuration version and sends no relay action or retry', async () => {
    const f = clientFixture(), value = envelope(); value.status.connectionTest = diagnostic(); f.respond(value);
    assert.equal((await f.client.testIoConnection(3)).status.connectionTest.status, 'RUNNING');
    assert.deepEqual(plain(f.calls[0]), { method: 'bms.ioModule.testConnection', params: { expectedVersion: 3 } });
    f.fail(new Error('Request timed out'));
    await assert.rejects(f.client.testIoConnection(3), /timed out/);
    assert.equal(f.calls.length, 2);
});

test('connection and control saves send only their own settings and exact version fences', async () => {
    const f = clientFixture(), value = envelope();
    const { version, slots, enabled, portName, unitId } = value.config;
    const connection = { enabled, portName, unitId };
    await f.client.saveIoConnection(connection, version);
    assert.deepEqual(plain(f.calls[0]), { method: 'bms.ioModule.saveConnection', params: { expectedVersion: 3, connection } });
    await f.client.saveIoControl({ slots, mode: 'MANUAL_TEST' }, 4, 7);
    assert.deepEqual(plain(f.calls[1]), { method: 'bms.ioModule.saveControl', params: {
        expectedVersion: 4, mode: 'MANUAL_TEST', expectedModeVersion: 7, slots
    } });
    assert.equal(f.calls[1].params.connection, undefined); assert.equal(f.calls[1].params.config, undefined);
    f.fail(new Error('Stale version'));
    await assert.rejects(f.client.saveIoConnection(connection, 3), /Stale version/);
    assert.equal(f.calls.length, 3);
});

function pageFixture({ admin = true, initial = envelope() } = {}) {
    const page = read('../src/lib/features/connectivity/IoModulePage.svelte');
    const script = page.match(/<script lang="ts">([\s\S]*?)<\/script>/)[1];
    const hooks = `
function syncDirty() {
    connectionDirty=connectionBaseline!==''&&JSON.stringify(connectionDraft)!==connectionBaseline;
    controlDirty=controlBaseline!==''&&JSON.stringify({mode:draftMode,slots:slotsDraft})!==controlBaseline;
    dirty=connectionDirty||controlDirty;
}
exports.page = {
    async load() {await load();syncDirty();}, async saveConnection() {await saveConnection();syncDirty();},
    async saveControl() {await saveControl();syncDirty();}, async confirmManualSave() {await confirmManualSave();syncDirty();},
    cancelConnectionEdits() {cancelConnectionEdits();syncDirty();}, cancelControlEdits() {cancelControlEdits();syncDirty();},
    writeOutput, observed, idleReturnBlocked, testConnection, connectionTestRunning,
    selectAlarm(...args) {selectAlarm(...args);syncDirty();},
    attach(value) {manualDialog=value;}, didCloseDialog() {confirmingManual=false;},
    state() {return {current,connectionDraft,slotsDraft,draftMode,connectionVersion,controlVersion,baselineModeVersion,
        connectionDirty,controlDirty,dirty,pending,pendingGroup,error,readError,notice,loading};},
    editConnection(change) {change(connectionDraft);syncDirty();},
    editControl(change) {change(slotsDraft);syncDirty();},
    editMode(mode) {draftMode=mode;syncDirty();}, dispose() {disposed=true;generation++;}};`;
    const exports = {}, gets = [], writes = [];
    const deferred = () => { let resolve, reject; const promise = new Promise((yes, no) => { resolve = yes; reject = no; }); return { promise, resolve, reject }; };
    const api = {
        getIoModule: () => { const next = deferred(); gets.push(next); return next.promise; },
        saveIoConnection: (connection, version) => { const next = deferred(); writes.push({ kind: 'connection', connection: plain(connection), version, ...next }); return next.promise; },
        saveIoControl: (control, version, modeVersion) => { const next = deferred(); writes.push({ kind: 'control', control: plain(control), version, modeVersion, ...next }); return next.promise; },
        testIoConnection: version => { const next = deferred(); writes.push({ kind: 'connection-test', version, ...next }); return next.promise; },
        setIoOutput: (channel, value, version) => { const next = deferred(); writes.push({ kind: 'output', channel, value, version, ...next }); return next.promise; }
    };
    runInNewContext(compile(script + hooks), { exports,
        require: name => name === 'svelte' ? { onMount() {} } : name.endsWith('bms-io-module') ? api : {},
        $props: () => ({ canConfigure: admin }), $state: value => value, $derived: value => value,
        setInterval, clearInterval, Error });
    const dialog = { open: false, showModal() { this.open = true; }, close() { this.open = false; exports.page.didCloseDialog(); } };
    exports.page.attach(dialog);
    return { page: exports.page, dialog, gets, writes, initial, async ready() {
        const pending = exports.page.load(); gets[0].resolve(initial); await pending;
    } };
}
test('read-only account cannot save either group, enter Manual Test or issue a relay command', async () => {
    const f = pageFixture({ admin: false, initial: envelope({ mode: 'MANUAL_TEST' }) }); await f.ready();
    f.page.editMode('AUTO'); f.page.editConnection(value => value.unitId = 1);
    await f.page.confirmManualSave(); await f.page.writeOutput(1, true);
    await f.page.saveControl(); await f.page.saveConnection(); await f.page.testConnection();
    assert.equal(f.dialog.open, false); assert.equal(f.writes.length, 0);
});
test('Save connection retains unsaved control settings and rebases only the unchanged control baseline', async () => {
    const f = pageFixture(); await f.ready();
    f.page.editConnection(value => value.unitId = 1); f.page.editMode('MANUAL_TEST');
    f.page.editControl(slots => slots[0].dataAlarmTypes = []);
    const saving = f.page.saveConnection(); await f.page.saveConnection();
    assert.equal(f.writes.length, 1); assert.equal(f.writes[0].kind, 'connection'); assert.equal(f.writes[0].version, 3);
    assert.equal(f.writes[0].connection.unitId, 1); assert.equal(f.writes[0].connection.slots, undefined);
    assert.equal(f.writes[0].connection.mode, undefined); assert.equal(f.page.state().pendingGroup, 'connection');
    const saved = envelope(); saved.config.unitId = 1; saved.config.version = 4; saved.status.modeVersion = 8;
    f.writes[0].resolve(saved); await saving;
    assert.equal(f.page.state().connectionDirty, false); assert.equal(f.page.state().controlDirty, true);
    assert.equal(f.page.state().draftMode, 'MANUAL_TEST'); assert.deepEqual(plain(f.page.state().slotsDraft[0].dataAlarmTypes), []);
    assert.equal(f.page.state().current.status.mode, 'AUTO');
    assert.equal(f.page.state().controlVersion, 4); assert.equal(f.page.state().baselineModeVersion, 8);
    await f.page.saveControl(); const controlSave = f.page.confirmManualSave();
    assert.equal(f.writes[1].version, 4); assert.equal(f.writes[1].modeVersion, 8);
    const manual = plain(saved); manual.status.mode = 'MANUAL_TEST'; manual.config.slots[0].dataAlarmTypes = [];
    f.writes[1].resolve(manual); await controlSave;
    assert.equal(f.page.state().controlDirty, false);
});
test('Save control ignores an invalid unsaved connection and retains it after the control response', async () => {
    const f = pageFixture(); await f.ready();
    f.page.editConnection(value => { value.unitId = 999; value.portName = '/dev/ttyS1'; });
    f.page.selectAlarm(0, 'LOW_SOC', false);
    const saving = f.page.saveControl();
    assert.equal(f.writes[0].kind, 'control'); assert.equal(f.writes[0].control.mode, 'AUTO');
    assert.deepEqual(f.writes[0].control.slots[0].dataAlarmTypes, []);
    assert.equal(f.writes[0].control.portName, undefined); assert.equal(f.writes[0].control.unitId, undefined);
    const saved = envelope(); saved.config.version = 4; saved.config.slots[0].dataAlarmTypes = [];
    f.writes[0].resolve(saved); await saving;
    assert.equal(f.page.state().connectionDraft.unitId, 999); assert.equal(f.page.state().connectionDraft.portName, '/dev/ttyS1');
    assert.equal(f.page.state().connectionDirty, true); assert.equal(f.page.state().controlDirty, false);
    assert.equal(f.page.state().connectionVersion, 4);
    await f.page.saveConnection(); assert.equal(f.writes.length, 1); assert.match(f.page.state().error, /1 to 254/);
});
test('Manual remains a draft until Save control and confirmation; Cancel sends nothing and retains the draft', async () => {
    const f = pageFixture(); await f.ready(); f.page.editMode('MANUAL_TEST');
    assert.equal(f.writes.length, 0); assert.equal(f.page.state().current.status.mode, 'AUTO');
    await f.page.confirmManualSave(); assert.equal(f.writes.length, 0);
    await f.page.saveControl(); assert.equal(f.dialog.open, true); assert.equal(f.writes.length, 0);
    f.dialog.close(); await f.page.confirmManualSave(); assert.equal(f.writes.length, 0);
    assert.equal(f.page.state().draftMode, 'MANUAL_TEST');
    await f.page.saveControl(); const saving = f.page.confirmManualSave();
    await f.page.confirmManualSave(); await f.page.saveControl(); assert.equal(f.writes.length, 1);
    assert.equal(f.writes[0].kind, 'control'); assert.equal(f.writes[0].control.mode, 'MANUAL_TEST');
    assert.equal(f.writes[0].modeVersion, 7); assert.equal(f.writes[0].version, 3);
    assert.equal(f.page.state().current.status.mode, 'AUTO');
    f.writes[0].resolve(envelope({ mode: 'MANUAL_TEST' })); await saving;
    assert.equal(f.page.state().current.status.mode, 'MANUAL_TEST'); assert.equal(f.dialog.open, false);
    assert.equal(f.page.state().controlDirty, false);
});
test('Cancel connection and Cancel control reset only their own draft group', async () => {
    const f = pageFixture(); await f.ready();
    f.page.editConnection(value => value.unitId = 1); f.page.editMode('MANUAL_TEST');
    f.page.cancelConnectionEdits();
    assert.equal(f.page.state().connectionDraft.unitId, 254); assert.equal(f.page.state().draftMode, 'MANUAL_TEST');
    assert.equal(f.page.state().connectionDirty, false); assert.equal(f.page.state().controlDirty, true);
    f.page.editConnection(value => value.portName = '/dev/ttyS1'); f.page.cancelControlEdits();
    assert.equal(f.page.state().draftMode, 'AUTO'); assert.equal(f.page.state().connectionDraft.portName, '/dev/ttyS1');
    assert.equal(f.page.state().connectionDirty, true); assert.equal(f.page.state().controlDirty, false);
});
test('Manual ignores retained mappings with no strings; Auto validates mappings when saving control', async () => {
    const initial = envelope(); initial.strings = []; initial.config.slots[1].stringKey = 'str1';
    const f = pageFixture({ initial }); await f.ready(); f.page.editMode('MANUAL_TEST');
    f.page.selectAlarm(0, 'LOW_SOC', false);
    assert.deepEqual(plain(f.page.state().slotsDraft[0].dataAlarmTypes), ['LOW_SOC']);
    await f.page.saveControl(); const saving = f.page.confirmManualSave();
    assert.deepEqual(f.writes[0].control.slots, initial.config.slots);
    const manual = plain(initial); manual.status.mode = 'MANUAL_TEST'; manual.status.outputs.forEach(output => output.sourceState = 'MANUAL');
    f.writes[0].resolve(manual); await saving;
    f.page.editMode('AUTO'); await f.page.saveControl();
    assert.equal(f.writes.length, 1); assert.match(f.page.state().error, /different string/);
});
test('enabling an unsaved connection does not permit Manual until Save connection succeeds', async () => {
    const f = pageFixture({ initial: envelope({ enabled: false }) }); await f.ready();
    f.page.editConnection(value => value.enabled = true); f.page.editMode('MANUAL_TEST');
    await f.page.saveControl(); assert.equal(f.writes.length, 0); assert.match(f.page.state().error, /Enable and save the connection/);
    const connectionSave = f.page.saveConnection();
    const connected = envelope(); connected.config.version = 4; connected.status.modeVersion = 8;
    f.writes[0].resolve(connected); await connectionSave;
    assert.equal(f.page.state().draftMode, 'MANUAL_TEST');
    await f.page.saveControl(); const controlSave = f.page.confirmManualSave();
    assert.equal(f.writes[1].version, 4); assert.equal(f.writes[1].modeVersion, 8);
    f.writes[1].resolve(envelope({ mode: 'MANUAL_TEST' })); await controlSave;
});
test('polling preserves both dirty groups and their old fences across external changes', async () => {
    const f = pageFixture(); await f.ready(); f.page.editConnection(value => value.unitId = 1); f.page.editMode('MANUAL_TEST');
    const poll = f.page.load(), changed = envelope({ mode: 'MANUAL_TEST' }); changed.config.version = 4; changed.status.modeVersion = 9;
    f.gets[1].resolve(changed); await poll;
    assert.equal(f.page.state().connectionDraft.unitId, 1); assert.equal(f.page.state().draftMode, 'MANUAL_TEST');
    assert.equal(f.page.state().connectionVersion, 3); assert.equal(f.page.state().controlVersion, 3);
    assert.equal(f.page.state().baselineModeVersion, 7);
    const saving = f.page.saveControl();
    assert.equal(f.writes[0].version, 3); assert.equal(f.writes[0].modeVersion, 7);
    f.writes[0].reject(new Error('I/O configuration changed')); await saving;
    assert.equal(f.page.state().connectionDirty, true); assert.equal(f.page.state().controlDirty, true);
});
test('our connection save does not rebase a dirty control draft over an external runtime mode change', async () => {
    const f = pageFixture(); await f.ready(); f.page.editConnection(value => value.unitId = 1); f.page.editMode('MANUAL_TEST');
    // Legacy setMode can change runtime mode without advancing config.version.
    const external = envelope({ mode: 'MANUAL_TEST' }); external.status.modeVersion = 8;
    const poll = f.page.load(); f.gets[1].resolve(external); await poll;
    const saving = f.page.saveConnection(), saved = plain(external); saved.config.version = 4; saved.config.unitId = 1;
    f.writes[0].resolve(saved); await saving;
    assert.equal(f.page.state().controlVersion, 3); assert.equal(f.page.state().baselineModeVersion, 7);
    assert.equal(f.page.state().controlDirty, true);
    const controlSave = f.page.saveControl(); assert.equal(f.writes[1].modeVersion, 7); assert.equal(f.writes[1].version, 3);
    f.writes[1].reject(new Error('I/O mode changed')); await controlSave;
    assert.match(f.page.state().error, /mode changed/);
});
test('stale polling cannot overwrite an acknowledged group save', async () => {
    const f = pageFixture(); await f.ready(); f.page.editConnection(value => value.unitId = 1);
    const oldPoll = f.page.load(), saving = f.page.saveConnection(), saved = envelope(); saved.config.unitId = 1; saved.config.version = 4;
    f.writes[0].resolve(saved); await saving; f.gets[1].resolve(envelope()); await oldPoll;
    assert.equal(f.page.state().current.config.unitId, 1); assert.equal(f.page.state().connectionDirty, false);
});
test('Save connection can reapply unchanged settings while offline, but not repeatedly save a healthy unchanged connection', async () => {
    const healthy = pageFixture(); await healthy.ready(); await healthy.page.saveConnection(); assert.equal(healthy.writes.length, 0);
    const f = pageFixture({ initial: envelope({ connection: 'CONNECTING' }) }); await f.ready();
    const saving = f.page.saveConnection(); assert.equal(f.writes[0].kind, 'connection'); assert.equal(f.writes[0].connection.unitId, 254);
    assert.equal(f.writes[0].connection.slots, undefined); assert.equal(f.writes[0].connection.mode, undefined);
    f.writes[0].resolve(envelope()); await saving;
});
test('connection test ignores unsaved control edits but blocks unsaved connection edits or a running diagnostic', async () => {
    const f = pageFixture(); await f.ready(); f.page.editMode('MANUAL_TEST'); f.page.selectAlarm(0, 'LOW_SOC', false);
    const requested = f.page.testConnection();
    assert.equal(f.writes[0].kind, 'connection-test'); assert.equal(f.writes[0].version, 3);
    const result = envelope(); result.status.connectionTest = diagnostic(); f.writes[0].resolve(result); await requested;
    assert.equal(f.page.state().draftMode, 'MANUAL_TEST'); assert.equal(f.page.state().current.status.mode, 'AUTO');
    await f.page.testConnection(); assert.equal(f.writes.length, 1);
    const other = pageFixture(); await other.ready(); other.page.editConnection(value => value.unitId = 1);
    await other.page.testConnection(); assert.equal(other.writes.length, 0); assert.match(other.page.state().error, /connection changes/);
    other.page.cancelConnectionEdits(); const probe = other.page.testConnection(); other.writes[0].resolve(envelope()); await probe;
});
test('active diagnostic works with no strings and offline state; logs remain backend-authoritative through polling', async () => {
    const initial = envelope({ connection: 'CONNECTING' }); initial.strings = []; initial.config.slots.forEach(slot => slot.stringKey = null);
    initial.status.outputs.forEach(output => { output.actual = null; output.sourceState = 'UNASSIGNED'; });
    const f = pageFixture({ initial }); await f.ready();
    const requested = f.page.testConnection(); await f.page.testConnection(); assert.equal(f.writes.length, 1);
    const running = plain(initial); running.status.connectionTest = diagnostic(); f.writes[0].resolve(running); await requested;
    assert.equal(f.page.state().pending, false); assert.equal(f.page.idleReturnBlocked(), true);
    const poll = f.page.load(), failed = plain(initial); failed.status.connectionTest = diagnostic('FAILED');
    f.gets[1].resolve(failed); await poll;
    assert.equal(f.page.connectionTestRunning(), false); assert.equal(f.page.idleReturnBlocked(), false);
    assert.equal(f.page.state().current.status.connectionTest.log[1].message, 'ModbusIOException: port /dev/ttyS9: Resource busy <device>');
    assert.equal(f.page.observed(true), null); assert.equal(f.page.state().notice, '');
});
test('actual Manual mode allows OFF regardless of alarms; Auto and offline states reject relay actions', async () => {
    const f = pageFixture({ initial: envelope({ mode: 'MANUAL_TEST' }) }); await f.ready();
    const writing = f.page.writeOutput(1, false); await f.page.writeOutput(1, true);
    assert.equal(f.writes.length, 1); assert.equal(f.writes[0].value, false); assert.equal(f.writes[0].version, 7);
    assert.equal(f.page.state().current.status.outputs[0].desired, true);
    f.writes[0].resolve(envelope({ mode: 'MANUAL_TEST' })); await writing;
    assert.equal(f.page.state().current.status.outputs[0].confirmed, false);
    for (const initial of [envelope(), envelope({ mode: 'MANUAL_TEST', connection: 'OFFLINE' })]) {
        const blocked = pageFixture({ initial }); await blocked.ready(); await blocked.page.writeOutput(1, true);
        assert.equal(blocked.writes.length, 0);
    }
});
test('mutation errors remain visible without retry and unmounted pages ignore late diagnostic responses', async () => {
    const f = pageFixture(); await f.ready();
    const failed = f.page.testConnection(); f.writes[0].reject(new Error('I/O configuration changed')); await failed;
    assert.equal(f.page.state().error, 'I/O configuration changed'); assert.equal(f.writes.length, 1);
    const late = f.page.testConnection(); f.page.dispose(); const value = envelope(); value.status.connectionTest = diagnostic('PASSED');
    f.writes[1].resolve(value); await late; assert.equal(f.page.state().current.status.connectionTest, null);
});
test('bad connection settings reject only connection saves, while control saves enforce Auto mapping validity', async () => {
    const f = pageFixture(); await f.ready(); f.page.editConnection(value => value.unitId = 255); await f.page.saveConnection();
    assert.equal(f.writes.length, 0); assert.match(f.page.state().error, /1 to 254/);
    f.page.editConnection(value => { value.unitId = 1; value.portName = ''; }); await f.page.saveConnection();
    assert.match(f.page.state().error, /Select PORT/); assert.equal(f.writes.length, 0);
    f.page.editControl(slots => slots[1].stringKey = 'str1'); await f.page.saveControl();
    assert.match(f.page.state().error, /different string/); assert.equal(f.writes.length, 0);
});
test('failed polling marks cached readback unknown and idle return stays blocked by Manual or either dirty group', async () => {
    const f = pageFixture(); await f.ready(); assert.equal(f.page.idleReturnBlocked(), false);
    f.page.editConnection(value => value.unitId = 1); assert.equal(f.page.idleReturnBlocked(), true); f.page.cancelConnectionEdits();
    f.page.editMode('MANUAL_TEST'); assert.equal(f.page.idleReturnBlocked(), true); f.page.cancelControlEdits();
    const poll = f.page.load(); f.gets[1].reject(new Error('Connection lost')); await poll;
    assert.equal(f.page.observed(true), null); assert.equal(f.page.state().readError, 'Connection lost');
    const manual = pageFixture({ initial: envelope({ mode: 'MANUAL_TEST' }) }); await manual.ready();
    assert.equal(manual.page.idleReturnBlocked(), true);
});
test('actual navigation/profile enables I/O for BMS only and keeps it available to read-only users', () => {
    const navigation = {}, device = {};
    runInNewContext(compile(read('../src/lib/navigation.ts')), { exports: navigation, require: () => ({}) });
    runInNewContext(compile(read('../src/lib/device-config.ts')), { exports: device, require: () => navigation });
    const profile = JSON.parse(read('../static/config/device-config.bms.example.json'));
    assert.equal(device.getNavigationForConfig(profile).flatMap(group => group.items).some(item => item.id === 'io-module'), true);
    for (const product of ['rts', 'unified']) {
        const config = { ...profile, device: { ...profile.device, product } };
        assert.equal(device.getNavigationForConfig(config).flatMap(group => group.items).some(item => item.id === 'io-module'), false);
    }
});
