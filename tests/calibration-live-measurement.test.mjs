import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { runInNewContext } from 'node:vm';
import ts from 'typescript';
const exports = {};
runInNewContext(ts.transpileModule(readFileSync(new URL('../src/lib/features/bms/initial-baseline-real.ts', import.meta.url), 'utf8'), { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } }).outputText, { exports });
const now = Date.parse('2026-10-30T10:00:00Z');
function fixture() {
 return { event: { calibrationEventId: 1, status: 'ACTIVE', currentStageId: 2, configuration: { stringKey: 'str1', currentDirection: 'NEGATIVE', snapshotFreshnessSeconds: 30 }, processes: [{ calibrationProcessId: 3, calibrationStageId: 2, attemptNumber: 2, type: 'CHARGE', state: 'ACTIVE', startedAt: new Date(now - 60000).toISOString() }] }, samples: [], telemetry: { stringIndex: 1, active: true, calculation: { calculatorAvailable: true, snapshotStale: false, snapshotTimestamp: now - 1000 }, summary: { stringVoltage: 240, stringCurrent: 10, avgTemperature: 25 }, cells: [] } };
}
const value = a => exports.processMeasurementNumber(a, 'CHARGE', 'stringVoltageV', now);
const sample = { calibrationEventId: 1, calibrationStageId: 2, calibrationProcessId: 3, processAttemptNumber: 2, persistenceReason: 'FINAL_SNAPSHOT', stringVoltageV: 260, sampleId: 1 };
test('active and blocked use fresh same-string telemetry without runtime measurements', () => {
 const a = fixture(); assert.equal(value(a), 240); assert.equal(exports.processMeasurementNumber(a, 'CHARGE', 'domainCurrentA', now), -10); a.event.processes[0].state = 'BLOCKED'; assert.equal(value(a), 240);
});
test('completed uses only final evidence belonging to current event/stage/attempt', () => {
 const a = fixture(); a.event.processes[0].state = 'COMPLETED'; assert.equal(value(a), null); a.samples = [sample]; assert.equal(value(a), 260);
 for (const [key, bad] of [['calibrationEventId', 9], ['calibrationStageId', 9], ['processAttemptNumber', 1], ['persistenceReason', 'START_SNAPSHOT']]) { a.samples = [{ ...sample, [key]: bad }]; assert.equal(value(a), null); }
});
test('unstarted, failed, historical and closed cannot show current telemetry', () => {
 for (const state of ['NOT_STARTED', 'FAILED']) { const a = fixture(); a.event.processes[0].state = state; assert.equal(value(a), null); }
 const a = fixture(); a.event.currentStageId = 9; assert.equal(value(a), null); a.event.currentStageId = 2; a.event.status = 'COMPLETED'; assert.equal(value(a), null);
});
test('wrong string, stale, missing and pre-attempt snapshots unavailable', () => {
 for (const modify of [a => a.telemetry.stringIndex = 2, a => a.telemetry = null, a => a.telemetry.calculation.snapshotStale = true, a => a.telemetry.calculation.calculatorAvailable = false, a => a.telemetry.calculation.snapshotTimestamp = now - 31000, a => a.telemetry.calculation.snapshotTimestamp = null, a => a.event.processes[0].startedAt = new Date(now).toISOString()]) { const a = fixture(); modify(a); assert.equal(value(a), null); }
});
test('completed cooldown never mixes live ambient with historical cells', () => {
 const a = fixture(); a.event.processes[0].type = 'COOL_DOWN_TO_AMBIENT'; a.event.processes[0].state = 'COMPLETED'; a.telemetry.summary.ambientTemperature = 99;
 a.samples = [{ ...sample, ambientTemperatureC: 25, cells: [{ temperatureC: 25.2 }] }];
 const result = exports.initialBaselineCooldownTemperature(a, now); assert.equal(result.ambientTemperatureC, 25); assert.equal(result.farthestCellTemperatureC, 25.2);
});
