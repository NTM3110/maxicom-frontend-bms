import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { runInNewContext } from 'node:vm';
import ts from 'typescript';

const read = path => readFileSync(new URL(path, import.meta.url), 'utf8');
const compile = source => ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } }).outputText;
const plain = value => JSON.parse(JSON.stringify(value));
function fixture() {
    const ports = ['/dev/ttyS1', '/dev/ttyS7', '/dev/ttyS9'].map((port, i) => ({
        id: `modbus${i}`, alias: `PORT${i + 1}`, port, baudRate: 9600, dataBits: 8, stopBits: 1,
        parity: 'PARITY_NONE', batchAcquisition: true, responseTimeoutMs: 100, moduleRestMs: 0, batchLogMode: 'SUMMARY_AND_FAILURES'
    }));
    const legacyWrites = [], ioCalls = [];
    const deferred = () => { let resolve, reject; const promise = new Promise((yes, no) => { resolve = yes; reject = no; }); return { promise, resolve, reject }; };
    const api = {
        hasBmsSession: () => true,
        listBmsSerialPorts: async () => ports,
        listBmsTcpBridges: async () => [],
        getBmsJournalLimits: async () => ({}),
        updateBmsSerialPort: value => { const next = deferred(); legacyWrites.push({ value: plain(value), ...next }); return next.promise; }
    };
    const ioApi = {
        getIoModule: async () => { ioCalls.push('getIoModule'); throw new Error('I/O module lookup unavailable'); },
        saveIoSerial: async () => { ioCalls.push('saveIoSerial'); throw new Error('Unexpected I/O-only serial update'); }
    };
    const contracts = {};
    runInNewContext(compile(read('../src/lib/contracts/connectivity.ts')), { exports: contracts });
    const source = read('../src/lib/features/connectivity/SerialTcpPage.svelte').match(/<script lang="ts">([\s\S]*?)<\/script>/)[1];
    const hooks = `exports.page={loadBmsPorts,save,editBmsSerial,
        state(){return{bmsPorts,bmsSerial,dialogOpen,error,notice,saving};},
        editFormat(change){change(bmsSerial);}, editAlias(value){editingBmsAlias=value;},
        editTiming(timeout,rest){bmsResponseTimeoutMs=timeout;bmsModuleRestMs=rest;}};`;
    const exports = {};
    runInNewContext(compile(source + hooks), { exports,
        require: name => name === 'svelte' ? { onMount() {} } : name.endsWith('bms-io-module') ? ioApi
            : name.endsWith('bms-api') ? api : name.endsWith('contracts/connectivity') ? contracts : {},
        $props: () => ({ config: { device: { product: 'bms' }, connectivity: { tcp: true } } }),
        $state: value => value, $derived: value => value, Error });
    return { page: exports.page, ports, legacyWrites, ioCalls, async ready() { await exports.page.loadBmsPorts(); } };
}
test('Serial & TCP loads all native ports independently of I/O diagnostic availability', async () => {
    const f = fixture(); await f.ready();
    assert.equal(f.page.state().bmsPorts.length, 3); assert.equal(f.page.state().error, '');
    assert.equal(f.ioCalls.length, 0);
});
test('all three shared BMS ports use the native serial update API with no I/O-only override', async () => {
    const f = fixture(); await f.ready();
    for (const port of f.page.state().bmsPorts) {
        f.page.editBmsSerial(port);
        f.page.editFormat(form => { form.baudRate = '19200'; form.parity = 'PARITY_EVEN'; form.stopBits = '2'; });
        const saving = f.page.save(); await f.page.save();
        const request = f.legacyWrites.at(-1);
        assert.equal(f.legacyWrites.length, Number(port.id.slice(-1)) + 1);
        assert.equal(request.value.id, port.id); assert.equal(request.value.baudRate, 19200);
        assert.equal(request.value.parity, 'PARITY_EVEN'); assert.equal(request.value.stopBits, 2);
        assert.equal(request.value.responseTimeoutMs, 100);
        request.resolve(f.ports[Number(port.id.slice(-1))]); await saving;
        assert.equal(f.page.state().dialogOpen, false);
    }
    assert.equal(f.ioCalls.length, 0);
});
test('native alias and batch timing remain editable for every BMS port, including PORT3', async () => {
    const f = fixture(); await f.ready(); f.page.editBmsSerial(f.page.state().bmsPorts[2]);
    f.page.editAlias('Shared RS485 bus'); f.page.editTiming(250, 5);
    const saving = f.page.save();
    assert.equal(f.legacyWrites[0].value.alias, 'Shared RS485 bus');
    assert.equal(f.legacyWrites[0].value.responseTimeoutMs, 250); assert.equal(f.legacyWrites[0].value.moduleRestMs, 5);
    f.legacyWrites[0].resolve(f.ports[2]); await saving;
    assert.equal(f.ioCalls.length, 0);
});
test('backend shared-port validation errors stay visible without retry or fallback to a second API', async () => {
    const f = fixture(); await f.ready(); f.page.editBmsSerial(f.page.state().bmsPorts[2]);
    f.page.editFormat(form => { form.baudRate = '115200'; form.dataBits = '7'; });
    const saving = f.page.save();
    assert.equal(f.legacyWrites[0].value.baudRate, 115200); assert.equal(f.legacyWrites[0].value.dataBits, 7);
    f.legacyWrites[0].reject(new Error('Active I/O module requires a supported serial format')); await saving;
    assert.equal(f.page.state().dialogOpen, true);
    assert.equal(f.page.state().error, 'Active I/O module requires a supported serial format');
    assert.equal(f.legacyWrites.length, 1); assert.equal(f.ioCalls.length, 0);
});
test('native timing validation rejects invalid values before serial mutation', async () => {
    const f = fixture(); await f.ready(); f.page.editBmsSerial(f.page.state().bmsPorts[2]); f.page.editTiming(-1, 0);
    await f.page.save();
    assert.match(f.page.state().error, /Response timeout must/); assert.equal(f.legacyWrites.length, 0);
    assert.equal(f.ioCalls.length, 0);
});
