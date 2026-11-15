import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import ts from 'typescript';

const source = readFileSync(new URL('../src/lib/services/bms-alarm-summary.ts', import.meta.url), 'utf8');
const { outputText } = ts.transpileModule(source, { compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS } });
const exports = {};
runInNewContext(outputText, { exports });
const { countActiveAlarms, countFleetActiveAlarms, initialAlarmStringKey, alarmOccurrenceEvaluation } = exports;
const active = (alarm = 'CELL_TEMPERATURE') => ({ alarm, conditionActive: true });

test('fleet header totals alarms, rather than the number of strings with alarms', () => {
    const byString = { str1: [active(), active('CELL_RESISTANCE'), active('LOW_SOC')], str2: [] };
    assert.equal(countActiveAlarms(byString.str1), 3);
    assert.equal(countFleetActiveAlarms(['str1', 'str2'], byString), 3);
    byString.str2.push(active(), active('CELL_RESISTANCE'));
    assert.equal(countFleetActiveAlarms(['str1', 'str2'], byString), 5);
});

test('sensor failures form one active group per string, matching the monitor and panel', () => {
    const byString = { str1: [active('SENSOR_MODULE_FAILURE'), active('SENSOR_MODULE_FAILURE'), active()],
        str2: [active('SENSOR_MODULE_FAILURE'), active('SENSOR_MODULE_FAILURE')] };
    assert.equal(countActiveAlarms(byString.str1), 2);
    assert.equal(countActiveAlarms(byString.str2), 1);
    assert.equal(countFleetActiveAlarms(['str1', 'str2'], byString), 3);
});

test('open but inactive or cleared occurrences do not inflate the active total', () => {
    assert.equal(countActiveAlarms([
        { ...active(), conditionActive: false, clearedAt: null },
        { ...active('CELL_RESISTANCE'), conditionActive: false, clearedAt: '2026-11-05T00:00:00Z' },
        { ...active('SENSOR_MODULE_FAILURE'), conditionActive: false }, active('LOW_SOC')
    ]), 1);
});

test('unknown lists keep the fleet total unavailable, while known empty is zero', () => {
    assert.equal(countActiveAlarms(null), null);
    assert.equal(countActiveAlarms(undefined), null);
    assert.equal(countActiveAlarms([]), 0);
    assert.equal(countFleetActiveAlarms(['str1', 'str2'], { str1: [active()], str2: null }), null);
    assert.equal(countFleetActiveAlarms(['str1', 'str2'], { str1: [] }), null);
    assert.equal(countFleetActiveAlarms([], {}), 0);
});

test('badge navigation selects the requested string even when another string is first', () => {
    const strings = [{ id: 'str1' }, { id: 'str2' }];
    assert.equal(initialAlarmStringKey(strings, 'str2'), 'str2');
    assert.equal(initialAlarmStringKey(strings, ''), 'str1');
});

test('a removed requested string never silently selects a different string', () => {
    assert.equal(initialAlarmStringKey([{ id: 'str1' }], 'str2'), '');
    assert.equal(initialAlarmStringKey([], 'str2'), '');
    assert.equal(initialAlarmStringKey([], ''), '');
});

test('resistance occurrence shows the evaluation of its own cell', () => {
    const occurrence = (cellIndex) => ({ alarm: 'CELL_RESISTANCE', cellIndex });
    const frame = {
        stale: false,
        alarmEvaluations: { CELL_RESISTANCE: 'AVAILABLE' },
        cellResistanceEvaluations: { 1: 'AVAILABLE', 2: 'INVALID', 3: 'UNAVAILABLE' }
    };
    assert.equal(alarmOccurrenceEvaluation(frame, occurrence(1)), 'AVAILABLE');
    assert.equal(alarmOccurrenceEvaluation(frame, occurrence(2)), 'INVALID');
    assert.equal(alarmOccurrenceEvaluation(frame, occurrence(3)), 'UNAVAILABLE');
    assert.equal(alarmOccurrenceEvaluation(frame, occurrence(4)), 'UNAVAILABLE');
    assert.equal(alarmOccurrenceEvaluation(null, occurrence(2)), 'UNAVAILABLE');
    assert.equal(alarmOccurrenceEvaluation({ ...frame, stale: true }, occurrence(2)), 'UNAVAILABLE');
    assert.equal(alarmOccurrenceEvaluation({ ...frame, cellResistanceEvaluations: undefined }, occurrence(2)), 'AVAILABLE');
});
