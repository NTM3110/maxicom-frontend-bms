import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { runInNewContext } from 'node:vm';
import ts from 'typescript';

const source = readFileSync(new URL('../src/lib/services/kiosk-keyboard.ts', import.meta.url), 'utf8');
const { outputText } = ts.transpileModule(source, {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 }
});
class Element {
    isConnected = true;
    closest(selector) {
        if (selector === 'label') return this.label ?? null;
        if (selector === '[data-keyboard-force-open]') return this.forceButton ? this : null;
        return this instanceof Input || this instanceof Textarea || this.isContentEditable ? this : null;
    }
}
class Input extends Element {
    type = 'text'; inputMode = ''; disabled = false; readOnly = false;
}
class Textarea extends Input {}
function fixture(notify, hostname = 'localhost', forceOpen) {
    const exports = {}, listeners = new Map(), timers = new Map();
    let observe, timerId = 0;
    runInNewContext(outputText, {
        exports, Element, HTMLElement: Element, HTMLInputElement: Input, HTMLTextAreaElement: Textarea,
        window: { location: { hostname } },
        document: {
            body: {},
            addEventListener: (name, handler) => listeners.set(name, handler),
            removeEventListener: (name) => listeners.delete(name)
        },
        MutationObserver: class {
            constructor(callback) { observe = callback; }
            observe() {} disconnect() { observe = undefined; }
        },
        setTimeout: (fn) => { timers.set(++timerId, fn); return timerId; },
        clearTimeout: (id) => timers.delete(id)
    });
    const dispose = exports.attachKioskKeyboard(notify, forceOpen);
    return {
        dispose, listeners, force: () => exports.forceOpenKioskKeyboard(),
        click: (target) => listeners.get('pointerdown')?.({ button: 0, target }),
        blur: (relatedTarget) => listeners.get('focusout')?.({ relatedTarget }),
        mutate: () => observe?.(),
        tick: () => { const callbacks = [...timers.values()]; timers.clear(); callbacks.forEach((fn) => fn()); }
    };
}
const settle = () => new Promise((resolve) => setImmediate(resolve));

test('Add String focus churn never hides keyboard; outside touch does', async () => {
    const actions = [], f = fixture(async (action) => { actions.push(action); });
    const input = new Input();
    f.click(input); await settle();
    for (const target of [null, new Element(), input]) f.blur(target);
    f.tick(); await settle();
    assert.deepEqual(actions, ['normal']);
    f.click(new Element()); f.tick(); await settle();
    assert.deepEqual(actions, ['normal', 'hide']);
    f.dispose();
});

test('touching another field cancels hide and skips obsolete queued layouts', async () => {
    const actions = []; let release;
    const f = fixture((action) => {
        actions.push(action);
        return actions.length === 1 ? new Promise((resolve) => { release = resolve; }) : Promise.resolve();
    });
    f.click(new Input());
    f.click(new Element());
    const number = new Input(); number.type = 'number';
    f.click(number);
    f.click(new Input());
    f.click(number);
    f.tick(); release(); await settle();
    assert.deepEqual(actions, ['normal', 'dialer']);
    f.dispose();
});

test('form labels open their input; removing the dialog hides even with ongoing DOM updates', async () => {
    const actions = [], f = fixture(async (action) => { actions.push(action); });
    const input = new Input(), caption = new Element();
    caption.label = { control: input };
    f.click(caption); await settle();
    input.isConnected = false;
    f.mutate(); f.mutate(); f.tick(); await settle();
    assert.deepEqual(actions, ['normal', 'hide']);
    f.dispose();
});

test('failed request can retry and remote browsers never control appliance keyboard', async () => {
    const actions = [], f = fixture(async (action) => {
        actions.push(action); if (actions.length === 1) throw new Error('offline');
    });
    const input = new Input(); f.click(input); await settle(); f.click(input); await settle();
    assert.deepEqual(actions, ['normal', 'normal']);
    f.dispose();
    const remote = fixture(async () => assert.fail('remote keyboard command'), '192.168.4.127');
    assert.equal(remote.listeners.size, 0);
});

test('unmount discards commands queued behind an in-flight request', async () => {
    const actions = []; let release;
    const f = fixture((action) => { actions.push(action); return new Promise((resolve) => { release = resolve; }); });
    f.click(new Input()); f.click(new Element()); f.tick(); f.dispose();
    release(); await settle();
    assert.deepEqual(actions, ['normal']);
    assert.equal(f.listeners.size, 0);
});


test('logo force clears delayed hide and works without an active input', async () => {
    const actions = [], f = fixture(async action => actions.push(action), 'localhost', async () => actions.push('force'));
    f.click(new Input()); await settle();
    f.click(new Element());
    const logo = new Element(); logo.forceButton = true;
    f.click(logo); await f.force(); f.tick(); await settle();
    assert.deepEqual(actions, ['normal', 'force']);
    f.mutate(); f.tick(); await settle();
    assert.deepEqual(actions, ['normal', 'force']);
    f.dispose();
});

test('force is ordered after in-flight hide; repeated request shares one operation', async () => {
    const actions = []; let release;
    const f = fixture(action => {
        actions.push(action);
        return action === 'hide' ? new Promise(resolve => release = resolve) : Promise.resolve();
    }, 'localhost', async () => actions.push('force'));
    f.click(new Input()); await settle(); f.click(new Element()); f.tick();
    const first = f.force(), second = f.force();
    assert.equal(first, second);
    assert.deepEqual(actions, ['normal', 'hide']);
    release(); await first;
    assert.deepEqual(actions, ['normal', 'hide', 'force']);
    f.dispose();
});

test('explicit force works remotely while automatic inputs stay local, and errors can retry', async () => {
    let calls = 0;
    const f = fixture(async () => assert.fail('remote automatic command'), '192.168.1.8', async () => {
        if (++calls === 1) throw new Error('controller unavailable');
    });
    assert.equal(f.listeners.size, 0);
    await assert.rejects(f.force(), /controller unavailable/);
    await f.force(); assert.equal(calls, 2);
    f.dispose(); await assert.rejects(f.force(), /not ready/);
});
