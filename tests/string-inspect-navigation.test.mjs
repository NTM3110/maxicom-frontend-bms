import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { runInNewContext } from 'node:vm';
import ts from 'typescript';

const read = path => readFileSync(new URL(path, import.meta.url), 'utf8');
const script = path => read(path).match(/<script lang="ts">([\s\S]*?)<\/script>/)[1];
const compile = source => ts.transpileModule(source, { compilerOptions: {
    module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022
} }).outputText;
const state = value => value;
const derived = Object.assign(value => value, { by: fn => fn() });

function setupFixture({ session = true } = {}) {
    const exports = {}, calls = [];
    runInNewContext(compile(script('../src/lib/features/bms/BatteryStringsPage.svelte') + `
        exports.inspect = inspectString;
    `), { exports, require: name => name === 'svelte' ? { onMount() {} } : {
        hasBmsSession: () => session
    }, $props: () => ({ onOpenMonitoring: key => calls.push(key) }), $state: state, Intl });
    return { inspect: exports.inspect, calls };
}
function shellFixture({ session = true, monitoringVisible = true } = {}) {
    const exports = {};
    const setup = { id: 'battery-strings', label: 'Battery String Setup' };
    const monitor = { id: 'health-monitor_bms', label: 'Battery Monitoring' };
    const navigationGroups = [{ items: monitoringVisible ? [setup, monitor] : [setup] }];
    runInNewContext(compile(script('../src/routes/+page.svelte') + `
        exports.shell = { openMonitoringString, selectItem,
            signIn(user) { currentUser = user; },
            state() { return { activeItem, monitoringStringKey, monitoringOverviewRevision }; }
        };
    `), { exports, require: name => name === 'svelte' ? { onMount() {} } : name.endsWith('/navigation')
        ? { navigationGroups } : name.endsWith('/device-config') ? { getNavigationForConfig: () => navigationGroups }
        : name.endsWith('/bms-api') ? { hasBmsSession: () => session } : {},
        $state: state, $derived: derived, $effect() {} });
    exports.shell.signIn({ username: 'admin', roles: ['PLATFORM_ADMIN'], passwordChangeRequired: false });
    return { ...exports.shell, setup, monitor };
}
function dashboardFixture({ initialKey = '', session = true, rows = [] } = {}) {
    const exports = {}, mounts = [];
    let data = rows, failure;
    const bms = { hasBmsSession: () => session, getBmsAssetSite: async () => ({ profile: {} }),
        listOpenBmsMonitoringAlarms: async () => [], listCalibrationEvents: async () => [] };
    runInNewContext(compile(script('../src/lib/features/bms/BmsDashboardPage.svelte') + `
        exports.page = { load,
            state() { return { expandedStringId, items, selectionError, error }; }
        };
    `), { exports, require: name => name === 'svelte' ? { onMount: fn => mounts.push(fn) }
        : name.endsWith('/bms-runtime-health') ? { getBmsHealthDashboardSnapshot: async () => { if (failure) throw failure; return data; } }
        : name.endsWith('/bms-alarm-summary') ? { countFleetActiveAlarms: () => 0 }
        : name.endsWith('/bms-asset-profile') ? { emptyBmsSiteProfile: () => ({}) }
        : name.endsWith('/bms-api') ? bms : {},
        $props: () => ({ initialExpandedStringKey: initialKey }), $state: state, $derived: derived,
        setInterval: () => 1, clearInterval() {}, Error });
    return { ...exports.page, start: () => mounts[0](), rows: value => data = value, fail: value => failure = value };
}
const row = id => ({ config: { id, stringIndex: Number(id.slice(3)) }, telemetry: {
    active: false, calculation: { snapshotStale: true }, summary: {
        avgVoltage: null, avgResistance: null, stringVoltage: null, stringCurrent: null, avgTemperature: null
    }
} });

test('Inspect sends the canonical string key to Battery Monitoring instead of requesting a detail modal', () => {
    const setup = setupFixture(), shell = shellFixture();
    setup.inspect({ id: 'str7', name: 'Renamed string', stringIndex: 7 });
    assert.deepEqual(setup.calls, ['str7']);
    shell.openMonitoringString(setup.calls[0]);
    assert.equal(shell.state().activeItem.id, 'health-monitor_bms');
    assert.equal(shell.state().monitoringStringKey, 'str7');
});
test('expired session, required password change, and unavailable monitoring route cannot navigate', () => {
    const setup = setupFixture({ session: false }); setup.inspect({ id: 'str7' });
    assert.deepEqual(setup.calls, []);
    for (const options of [{ session: false }, { monitoringVisible: false }]) {
        const shell = shellFixture(options); shell.openMonitoringString('str7');
        assert.equal(shell.state().activeItem.id, 'battery-strings');
        assert.equal(shell.state().monitoringStringKey, '');
    }
    const shell = shellFixture(); shell.signIn({ passwordChangeRequired: true }); shell.openMonitoringString('str7');
    assert.equal(shell.state().activeItem.id, 'battery-strings');
    shell.signIn(null); shell.openMonitoringString('str7');
    assert.equal(shell.state().activeItem.id, 'battery-strings');
});
test('monitoring retains the requested expansion through asynchronous loading and unavailable telemetry', async () => {
    const page = dashboardFixture({ initialKey: 'str7', rows: [row('str2'), row('str7')] });
    page.start();
    assert.equal(page.state().expandedStringId, 'str7');
    await page.load();
    assert.equal(page.state().expandedStringId, 'str7');
    assert.equal(page.state().items.length, 2);
    page.rows([row('str7'), row('str2')]); await page.load(false);
    assert.equal(page.state().expandedStringId, 'str7');
});
test('failed load preserves requested expansion for retry; deleted string returns to overview with explanation', async () => {
    const page = dashboardFixture({ initialKey: 'str7', rows: [row('str7')] });
    page.fail(new Error('Read unavailable')); page.start(); await page.load();
    assert.equal(page.state().expandedStringId, 'str7');
    assert.equal(page.state().error, 'Read unavailable');
    page.fail(null); await page.load(); assert.equal(page.state().expandedStringId, 'str7');
    page.rows([row('str2')]); await page.load(false);
    assert.equal(page.state().expandedStringId, null);
    assert.match(page.state().selectionError, /str7.*no longer available/);
});
test('empty string response is handled safely and ordinary monitoring navigation clears the Inspect target', async () => {
    const page = dashboardFixture({ initialKey: 'str7' }); page.start(); await page.load();
    assert.equal(page.state().expandedStringId, null); assert.equal(page.state().items.length, 0);
    const shell = shellFixture(); shell.openMonitoringString('str7'); shell.selectItem(shell.monitor);
    assert.equal(shell.state().monitoringStringKey, '');
});


test('selecting the Monitoring sidebar item while already expanded remounts the overview', () => {
    const shell = shellFixture();
    shell.openMonitoringString('str7');
    const before = shell.state();
    assert.equal(before.activeItem.id, 'health-monitor_bms');
    assert.equal(before.monitoringStringKey, 'str7');
    shell.selectItem(shell.monitor);
    const after = shell.state();
    assert.equal(after.activeItem.id, 'health-monitor_bms');
    assert.equal(after.monitoringStringKey, '');
    assert.equal(after.monitoringOverviewRevision, before.monitoringOverviewRevision + 1);
});
