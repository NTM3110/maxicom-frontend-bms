import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { runInNewContext } from 'node:vm';
import ts from 'typescript';

const source = readFileSync(new URL('../src/lib/services/bms-idle-return.ts', import.meta.url), 'utf8');
const { outputText } = ts.transpileModule(source, {
	compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 }
});

function fixture() {
	const exports = {};
	const document = new EventTarget();
	const window = new EventTarget();
	let time = 0, timer, locked = false, returns = 0;
	window.setInterval = (callback) => { timer = callback; return 1; };
	window.clearInterval = () => { timer = undefined; };
	runInNewContext(outputText, { exports, window, document, Date: { now: () => time } });
	const stop = exports.watchIdleReturn(1, () => locked, () => { returns += 1; });
	return {
		at(value) { time = value; timer?.(); },
		interact() { window.dispatchEvent(new Event('keydown')); },
		lock(value) { locked = value; },
		visible(value) {
			document.hidden = !value;
			document.dispatchEvent(new Event('visibilitychange'));
		},
		count() { return returns; },
		stop
	};
}

test('activity resets the timeout and reopening a background tab checks elapsed time', () => {
	const idle = fixture();
	idle.at(55_000);
	idle.interact();
	idle.at(60_000);
	assert.equal(idle.count(), 0);
	idle.visible(false);
	idle.at(115_000);
	assert.equal(idle.count(), 0);
	idle.visible(true);
	assert.equal(idle.count(), 1);
	idle.stop();
	idle.at(175_000);
	assert.equal(idle.count(), 1);
});

test('a protected edit defers return and gets a new full interval when resolved', () => {
	const idle = fixture();
	idle.lock(true);
	idle.at(60_000);
	assert.equal(idle.count(), 0);
	idle.lock(false);
	idle.at(70_000);
	idle.at(129_999);
	assert.equal(idle.count(), 0);
	idle.at(130_000);
	assert.equal(idle.count(), 1);
});
