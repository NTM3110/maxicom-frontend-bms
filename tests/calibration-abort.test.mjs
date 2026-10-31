import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { runInNewContext } from 'node:vm';
import ts from 'typescript';

// Exercise the component's actual guards without mutating a live event.
const source = readFileSync(new URL('../src/lib/features/bms/DischargeCalibrationPage.svelte', import.meta.url), 'utf8');
const script = source.match(/<script lang="ts">([\s\S]*?)<\/script>/)[1];
const parsed = ts.createSourceFile('calibration.ts', script, ts.ScriptTarget.Latest, true);
const names = new Set(['viewingCurrentStage', 'stageIsMutable', 'canAbortCurrentEvent', 'actionReady', 'actionInMutableScope']);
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
