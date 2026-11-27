import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import { test } from 'node:test';
import { parse } from 'svelte/compiler';
import ts from 'typescript';
const component = readFileSync(new URL('../src/lib/components/KeyboardLogoButton.svelte', import.meta.url), 'utf8');
function fixture(force, enabled = true) {
 const exports = {};
 const script = component.match(/<script lang="ts">([\s\S]*?)<\/script>/)[1];
 const code = ts.transpileModule(script + '\nexports.test = { openKeyboard, state: () => ({ pending, error }) };',
  { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } }).outputText;
 runInNewContext(code, { exports, Error, require: () => ({ forceOpenKioskKeyboard: force }),
  $props: () => ({ children: () => {}, enabled }), $state: value => value });
 return exports.test;
}
function expression(file, componentName, attributeName) {
 const source = readFileSync(new URL(file, import.meta.url), 'utf8');
 const ast = parse(source);
 function search(value) {
  if (!value || typeof value !== 'object') return;
  if (value.name === componentName && value.attributes) {
   const attr = value.attributes.find(a => a.name === attributeName);
   if (attr) return attr.value[0].expression;
  }
  for (const child of Object.values(value)) {
   if (Array.isArray(child)) { for (const node of child) { const found = search(node); if (found) return found; } }
   else { const found = search(child); if (found) return found; }
  }
 }
 const node = search(ast);
 assert.ok(node, `${componentName}.${attributeName} exists`);
 return source.slice(node.start, node.end);
}

test('real BMS profile enables login and sidebar logo, RTS stays static', () => {
 const config = JSON.parse(readFileSync(new URL('../static/config/device-config.bms.example.json', import.meta.url), 'utf8'));
 const login = expression('../src/lib/components/LoginPage.svelte', 'KeyboardLogoButton', 'enabled');
 const sidebar = expression('../src/routes/+page.svelte', 'AppSidebar', 'keyboardEnabled');
 assert.equal(runInNewContext(login, { config }), true);
 assert.equal(runInNewContext(sidebar, { deviceConfig: config }), true);
 config.device.product = 'rts';
 assert.equal(runInNewContext(login, { config }), false);
 assert.equal(runInNewContext(sidebar, { deviceConfig: config }), false);
});

test('actual logo handler prevents repeat requests and exposes retryable errors', async () => {
 let calls = 0, reject;
 const f = fixture(() => { calls++; return new Promise((_, fail) => reject = fail); });
 const first = f.openKeyboard(); await f.openKeyboard();
 assert.equal(calls, 1); assert.equal(f.state().pending, true);
 reject(new Error('controller unavailable')); await first;
 assert.equal(f.state().pending, false); assert.equal(f.state().error, 'controller unavailable');
 const second = f.openKeyboard(); assert.equal(calls, 2); reject(new Error('offline')); await second;
 const rts = fixture(() => assert.fail('RTS keyboard command'), false); await rts.openKeyboard();
});
