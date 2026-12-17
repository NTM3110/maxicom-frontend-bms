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

function setupFixture({ session = true, saveError = undefined } = {}) {
    const exports = {}, calls = [], writes = [];
    const bms = {
        hasBmsSession: () => session,
        async createBmsString(value) {
            writes.push({ method: 'create', value });
            if (saveError) throw new Error(saveError);
        },
        async updateBmsString(stringIndex, value, version) {
            writes.push({ method: 'update', stringIndex, value, version });
        },
        listBmsStrings: async () => [],
        listBmsSerialPorts: async () => [],
        listBmsTcpBridges: async () => [],
        getBmsModbusServer: async () => ({ ports: [] })
    };
    const loadService = name => {
        const exports = {};
        runInNewContext(compile(read(`../src/lib/services/${name}.ts`)), { exports, require: () => ({}) });
        return exports;
    };
    runInNewContext(compile(script('../src/lib/features/bms/BatteryStringsPage.svelte') + `
        Object.assign(exports, { inspect: inspectString, save, openAdd, openEdit, fromApi,
            fill(fields) { Object.assign(form, fields); },
            state() { return { formError, formOpen }; }
        });
    `), {
        exports, require: name => name === 'svelte' ? { onMount() {} }
            : name.endsWith('/bms-api') ? bms
            : name.endsWith('/bms-string-limits') || name.endsWith('/voltage-range') ? loadService(name.split('/').at(-1))
            : {},
        $props: () => ({ onOpenMonitoring: key => calls.push(key) }), $state: state, Intl, Error
    });
    return { ...exports, calls, writes };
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

const niCdString = {
    nominalCellVoltageV: 1.2, ratedVoltageV: 220, ratedCapacity: 125,
    cutoffVoltage: 1, floatVoltage: 1.4, boostVoltage: 1.55,
    floatVoltageToleranceV: 0.05, boostVoltageToleranceV: 0.05,
    serialPort: 'modbus0'
};

test('string setup submits 168 cells at 1.2 V on create and edit', async () => {
    const page = setupFixture();
    page.openAdd();
    page.fill({ ...niCdString, cellQty: 168 });
    await page.save();
    assert.equal(page.writes[0].method, 'create');
    assert.equal(page.writes[0].value.cellQty, 168);
    assert.equal(page.writes[0].value.nominalCellVoltageV, 1.2);
    assert.equal(page.writes[0].value.tcCurrentOffsetA, 0);
    assert.equal('dischargeCurrentDirection' in page.writes[0].value, false);
    assert.equal(page.state().formOpen, false);

    page.openEdit(page.fromApi({
        ...niCdString, id: 'str1', stringIndex: 1, configVersionId: 'v1',
        stringName: 'String 1', cellQty: 110, cellBrand: '', cellModel: '', rNew: 1450,
        serialPortId: 'modbus0', tcCurrentOffsetA: -0.3, dischargeCurrentDirection: 'POSITIVE'
    }));
    page.fill({ cellQty: 168 });
    await page.save();
    assert.equal(page.writes[1].method, 'update');
    assert.equal(page.writes[1].value.cellQty, 168);
    assert.equal(page.writes[1].value.nominalCellVoltageV, 1.2);
    assert.equal(page.writes[1].value.tcCurrentOffsetA, -0.3);
    assert.equal('dischargeCurrentDirection' in page.writes[1].value, false);
    assert.equal(page.writes[1].version, 'v1');
    assert.equal(page.state().formOpen, false);
});

test('string setup saves signed current offset in tenths of an ampere', async () => {
    const page = setupFixture();
    page.openAdd();
    page.fill({ ...niCdString, cellQty: 168 });
    for (const tcCurrentOffsetA of [undefined, 3276.8, -3276.8, 0.01]) {
        page.fill({ tcCurrentOffsetA });
        await page.save();
        assert.match(page.state().formError, /Current offset must be/);
        assert.equal(page.writes.length, 0);
    }

    page.fill({ tcCurrentOffsetA: 0.3 });
    await page.save();
    assert.equal(page.writes[0].value.tcCurrentOffsetA, 0.3);
});

test('editing a string with an unknown legacy offset omits the offset', async () => {
    const page = setupFixture();
    page.openEdit(page.fromApi({
        ...niCdString, id: 'str1', stringIndex: 1, configVersionId: 'v1',
        stringName: 'String 1', cellQty: 110, cellBrand: '', cellModel: '', rNew: 1450,
        serialPortId: 'modbus0'
    }));
    page.fill({ cellQty: 168 });
    await page.save();
    assert.equal(page.writes[0].method, 'update');
    assert.equal(page.writes[0].value.tcCurrentOffsetA, undefined);
});

test('string setup accepts input through 300 and displays a backend bridge rejection', async () => {
    const page = setupFixture({ saveError: 'TA Modbus unit range is invalid' });
    page.openAdd();
    page.fill(niCdString);
    for (const cellQty of [undefined, 0, 168.5, 301]) {
        page.fill({ cellQty });
        await page.save();
        assert.match(page.state().formError, /whole number from 1 to 300/);
        assert.equal(page.writes.length, 0);
    }

    page.fill({ cellQty: 300 });
    await page.save();
    assert.equal(page.writes[0].value.cellQty, 300);
    assert.equal(page.state().formError, 'TA Modbus unit range is invalid');
    assert.equal(page.state().formOpen, true);
});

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
