import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { runInNewContext } from 'node:vm';
import ts from 'typescript';

// Exercise the actual Svelte handler bodies; browser validation covers rendering/focus.
const page = readFileSync(new URL('../src/lib/features/bms/MaintenancePage.svelte', import.meta.url), 'utf8');
const script = page.match(/<script lang="ts">([\s\S]*?)<\/script>/)[1];
const compiled = ts.transpileModule(script + `
exports.testPage = {load, showRestartConfirmation, restartKiosk,
  attach(dialog) { restartDialog = dialog; },
  status() { return {isAdmin, restartingKiosk, busy, restartError, notice}; }};`, {
 compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 }
}).outputText;
function fixture({admin=true, transportFailed=false, principalRoles, principalFailed=false}={}) {
 let calls=0, resolve, reject;
 class TransportError extends Error {}
 const roles=admin?['PLATFORM_ADMIN']:['BMS_VIEWER'];
 const api={BmsTransportError:TransportError,hasBmsSession:()=>true,
  getBmsPrincipal:async()=>{if(transportFailed)throw new TransportError();if(principalFailed)throw new Error('Administrator permission is required');return {roles:principalRoles??roles}},
  getWifiStatus:async()=>({}),listMaintenanceStrings:async()=>[],listBmsSerialPorts:async()=>[],
  restartBmsKiosk:()=>{calls++;return new Promise((yes,no)=>{resolve=yes;reject=no})}};
 const exports={};
 runInNewContext(compiled,{exports,require:name=>name==='svelte'?{onMount(){},untrack:f=>f()}:
  name.endsWith('/bms-api')?api:name.endsWith('/app-auth')?{currentAppUser:()=>({roles})}:{},
  Error,$state:value=>value,$derived:value=>value,$effect(){},$props:()=>({}),
  localStorage:{getItem:()=>null,setItem(){}},setTimeout,clearTimeout});
 const dialog={open:false,showModal(){this.open=true},close(){this.open=false}};
 exports.testPage.attach(dialog);
 return {page:exports.testPage,dialog,calls:()=>calls,resolve:()=>resolve(),reject:()=>reject(new Error('Service unavailable'))};
}

test('admin can open and cancel confirmation without a system command; viewer cannot open it', async()=>{
 const admin=fixture();await admin.page.load();admin.page.showRestartConfirmation();
 assert.equal(admin.dialog.open,true);assert.equal(admin.calls(),0);
 admin.dialog.close();await admin.page.restartKiosk();assert.equal(admin.calls(),0);
 const viewer=fixture({admin:false});await viewer.page.load();viewer.page.showRestartConfirmation();
 assert.equal(viewer.dialog.open,false);await viewer.page.restartKiosk();assert.equal(viewer.calls(),0);
});
test('recovery remains reachable for signed-in admin when principal refresh transport fails', async()=>{
 const f=fixture({transportFailed:true});await f.page.load();f.page.showRestartConfirmation();
 assert.equal(f.page.status().isAdmin,true);assert.equal(f.dialog.open,true);
});
test('pending restart blocks duplicate submissions and only acknowledges accepted completion', async()=>{
 const f=fixture();await f.page.load();f.page.showRestartConfirmation();
 const first=f.page.restartKiosk();await f.page.restartKiosk();
 assert.equal(f.calls(),1);assert.equal(f.page.status().restartingKiosk,true);assert.equal(f.page.status().notice,'');
 f.resolve();await first;assert.equal(f.dialog.open,false);assert.equal(f.page.status().busy,false);
 assert.match(f.page.status().notice,/restart requested/);
});
test('failure stays visible in the open dialog and permits an explicit retry', async()=>{
 const f=fixture();await f.page.load();f.page.showRestartConfirmation();
 const pending=f.page.restartKiosk();f.reject();await pending;
 assert.equal(f.dialog.open,true);assert.equal(f.page.status().restartingKiosk,false);
 assert.equal(f.page.status().restartError,'Service unavailable');assert.equal(f.page.status().notice,'');
});

test('fresh non-admin principal and authoritative failures override cached admin presentation', async()=>{
 for(const options of [{principalRoles:['BMS_VIEWER']},{principalFailed:true}]) {
  const f=fixture(options);await f.page.load();f.page.showRestartConfirmation();
  assert.equal(f.page.status().isAdmin,false);assert.equal(f.dialog.open,false);
  await f.page.restartKiosk();assert.equal(f.calls(),0);
 }
});
