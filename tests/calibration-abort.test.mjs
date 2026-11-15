import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { runInNewContext } from 'node:vm';
import ts from 'typescript';

// Exercise the component's actual guards without mutating a live event.
const source = readFileSync(new URL('../src/lib/features/bms/DischargeCalibrationPage.svelte', import.meta.url), 'utf8');
const script = source.match(/<script lang="ts">([\s\S]*?)<\/script>/)[1];
const parsed = ts.createSourceFile('calibration.ts', script, ts.ScriptTarget.Latest, true);
const names = new Set(['viewingCurrentStage', 'stageIsMutable', 'canAbortCurrentEvent', 'actionReady', 'actionInMutableScope', 'applyEvent', 'manualProcessPrerequisites']);
const statements = parsed.statements.filter((statement) =>
    ts.isFunctionDeclaration(statement) ? names.has(statement.name?.text)
        : ts.isVariableStatement(statement) && statement.declarationList.declarations.some((declaration) => names.has(declaration.name.getText(parsed))));
assert.equal(statements.length, names.size);
const { outputText } = ts.transpileModule(statements.map((statement) => statement.getText(parsed)).join('\n'), {
    compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS }
});
function fixture({ state = 'FAILED', closed = false, viewingCurrent = true, reason = 'No cell data', acknowledged = ['LOAD_DISCONNECTED'], offered = true } = {}) {
    const action = { actionCode: 'ABORT_EVENT', enabled: true, requiresReason: true,
        requiresAcknowledgement: true, acknowledgementItems: ['LOAD_DISCONNECTED'] };
    const stage = { calibrationStageId: 12, state };
    const context = { currentStage: stage, viewedStage: viewingCurrent ? stage : { ...stage, calibrationStageId: 11 },
        event: { currentStageId: 12, closedAt: closed ? '2026-10-27T00:00:00Z' : null, allowedActions: offered ? [action] : [] },
        actionReason: reason, acknowledgedItems: acknowledged, $derived: (value) => value };
    runInNewContext(`${outputText}\nglobalThis.guards = { actionInMutableScope, actionReady };`, context);
    return { guards: context.guards, action };
}
for (const state of ['FAILED', 'BLOCKED', 'REVALIDATION_REQUIRED', 'COMPLETED']) {
    test(`Server-offered Abort remains actionable on an open current ${state} stage`, () => {
        const { guards, action } = fixture({ state });
        assert.equal(guards.actionInMutableScope(action) && guards.actionReady(action), true);
    });
}
test('Failed stage remains read-only for stage mutations', () => {
    const { guards, action } = fixture();
    for (const actionCode of ['COMPLETE_STAGE', 'FAIL_STAGE', 'REVALIDATE_STAGE']) {
        assert.equal(guards.actionInMutableScope({ ...action, actionCode }), false);
    }
});
test('Abort retains backend denial, closed/current stage, reason and acknowledgement guards', () => {
    for (const options of [{ closed: true }, { viewingCurrent: false }, { reason: '  ' }, { acknowledged: [] }, { offered: false }]) {
        const { guards, action } = fixture(options);
        assert.equal(guards.actionInMutableScope(action) && guards.actionReady(action), false);
    }
    const { guards, action } = fixture();
    assert.equal(guards.actionReady({ ...action, enabled: false }), false);
});

test('An authoritative close switches an open Initial Baseline workflow to the stopped summary', () => {
    const active = { calibrationEventId: 42, currentStageId: 12, eventType: 'INITIAL_BASELINE', closedAt: null };
    const stopped = { ...active, currentStageId: null, status: 'ABORTED', closedAt: '2026-11-15T00:00:00Z' };
    const context = {
        active, stopped, currentStage: { calibrationStageId: 12, state: 'BLOCKED' }, viewedStage: null,
        $derived: (value) => value, event: active, events: [active], selectedEventId: 42, viewedStageId: 12,
        workflowOpen: true, reportOpen: false, pendingDangerAction: { actionCode: 'ABORT_EVENT' },
        sameCalibrationCurve: () => true
    };
    runInNewContext(`${outputText}\napplyEvent(stopped, true, false);`, context);
    assert.equal(context.workflowOpen, false);
    assert.equal(context.reportOpen, true);
    assert.equal(context.event, stopped);
    assert.equal(context.pendingDangerAction, null);
});

test('manual start follows calibration process order and operator confirmations', () => {
    const context = { currentStage: null, viewedStage: null, event: null, $derived: (value) => value };
    runInNewContext(`${outputText}
globalThis.prerequisites = manualProcessPrerequisites;`, context);
    const first = (type, state = 'NOT_STARTED') => ({ order: 0, type, state });
    const prerequisites = context.prerequisites;
    assert.deepEqual(Array.from(prerequisites(first('COOL_DOWN_TO_AMBIENT'))), ['CHARGER_MCB_OPEN_FOR_COOLDOWN']);
    assert.deepEqual(Array.from(prerequisites(first('RECOVERY_CHARGE_TO_VBOOST'))), [
        'RECOVERY_CHARGE_SETPOINTS_REVIEWED', 'RECOVERY_CHARGER_MCB_CLOSED_CONFIRMED'
    ]);
    assert.equal(prerequisites(first('RECOVERY_FLOAT_STABILIZATION')), null);
    assert.equal(prerequisites(first('CONTROLLED_DISCHARGE', 'ACTIVE')), null);
    assert.equal(prerequisites(first('CONTROLLED_DISCHARGE')).length, 0);
});
