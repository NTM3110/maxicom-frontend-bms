import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import ts from 'typescript';
const source=readFileSync(new URL('../src/lib/services/bms-runtime-health.ts',import.meta.url),'utf8');
const exports={};const calls=[];
let response;
const compile = source => ts.transpileModule(source, { compilerOptions: {
    target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS
} }).outputText;
const limits = {};
runInNewContext(compile(readFileSync(new URL('../src/lib/services/bms-string-limits.ts', import.meta.url), 'utf8')), { exports: limits });
runInNewContext(compile(source), { exports, require: name => name === './bms-string-limits' ? limits : {
    bmsRpc: async (method, params) => { calls.push({ method, params }); return response; },
    getBmsDashboardSnapshot: async () => [{ config: { stringIndex: 1 }, readiness: null }]
} });
const health={expectedCellCount:110,componentsReady:true,readyTaComponentIndices:Array.from({length:110},(_,i)=>i+1),tcComponentReady:true,availableTaCount:110,tcDataState:'AVAILABLE',snapshotSequence:3,snapshotCapturedAt:123};
test('absent runtime response stays unknown instead of claiming zero sensors',()=>{
 assert.equal(exports.decodeRuntimeHealth(null),null);assert.equal(exports.decodeRuntimeHealth({}),null);
 assert.equal(exports.decodeRuntimeHealth({...health,availableTaCount:111}),null);
 assert.equal(exports.decodeRuntimeHealth({...health,readyTaComponentIndices:[0]}),null);
});
test('components ready and physical data unavailable are independent',()=>{
 const value=exports.decodeRuntimeHealth({...health,availableTaCount:0,tcDataState:'UNAVAILABLE'});
 assert.equal(value.componentsReady,true);assert.equal(value.availableTaCount,0);assert.equal(value.tcDataState,'UNAVAILABLE');
});
test('large strings retain runtime readiness and the last TA component index', () => {
    for (const expectedCellCount of [168, 205]) {
        const value = exports.decodeRuntimeHealth({
            ...health, expectedCellCount, availableTaCount: expectedCellCount,
            readyTaComponentIndices: Array.from({ length: expectedCellCount }, (_, i) => i + 1)
        });
        assert.equal(value.componentsReady, true);
        assert.equal(value.readyTaComponentIndices.at(-1), expectedCellCount);
    }
    assert.equal(exports.decodeRuntimeHealth({ ...health, expectedCellCount: 301 }), null);
});
test('dashboard reads authenticated runtime health even when lifecycle trace is absent',async()=>{
 response={health};const rows=await exports.getBmsHealthDashboardSnapshot();
 assert.equal(rows[0].readiness,null);assert.equal(rows[0].runtimeHealth.componentsReady,true);
 assert.equal(rows[0].runtimeHealth.availableTaCount,110);
 assert.equal(calls[0].method,'bms.strings.runtimeHealth');assert.equal(calls[0].params.stringIndex,1);
 response={};assert.equal((await exports.getBmsHealthDashboardSnapshot())[0].runtimeHealth,null);
});
