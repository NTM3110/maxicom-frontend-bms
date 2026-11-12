import { transformAsync } from '@babel/core';
import presetEnv from '@babel/preset-env';
import { cp, mkdir, readFile, readdir, realpath, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const [input, output] = process.argv.slice(2);
if (!input || !output) throw new Error('Usage: node scripts/build-edgehtml-preview.mjs BUILD_DIRECTORY NEW_OUTPUT_DIRECTORY');

const source = await realpath(input);
const destination = path.resolve(output);
if (destination === source || destination.startsWith(source + path.sep)) {
	throw new Error('Choose a preview directory outside the original build.');
}

const html = await readFile(path.join(source, 'index.html'), 'utf8');
const script = html.match(/<script>([\s\S]*?)<\/script>/);
const key = script?.[1].match(/\b(__sveltekit_\w+)\s*=/)?.[1];
const entries = [...(script?.[1].matchAll(/import\("([^"]+)"\)/g) ?? [])].map(match => match[1]);
const immutable = '/_app/immutable/';
if (!key || entries.length !== 2 || entries.some(entry => !entry.startsWith(immutable))) {
	throw new Error('Unexpected SvelteKit bootstrap format.');
}

const prefix = '/_app/edgehtml/';
const legacyEntries = entries.map(entry => entry.replace(immutable, prefix));
await mkdir(destination);
await cp(source, destination, { recursive: true });
const preview = path.join(destination, prefix.slice(1));
await mkdir(preview, { recursive: true });
const runtimeFiles = [
	['core-js-bundle/minified.js', 'polyfills.js', 'LICENSE'],
	['systemjs/dist/s.min.js', 'system.js', '../LICENSE'],
	['resize-observer-polyfill/dist/ResizeObserver.js', 'resize-observer.js', '../LICENSE']
];
const licenses = [];
for (const [moduleFile, name, license] of runtimeFiles) {
	const runtime = require.resolve(moduleFile);
	await cp(runtime, path.join(preview, name));
	licenses.push(`${moduleFile}\n${await readFile(path.resolve(path.dirname(runtime), license), 'utf8')}`);
}
await cp(new URL('./edgehtml-dom.js', import.meta.url), path.join(preview, 'dom.js'));
await writeFile(path.join(preview, 'licenses.txt'), licenses.join('\n\n'));

async function transformTree(relative = '') {
	const directory = path.join(source, immutable.slice(1), relative);
	for (const entry of await readdir(directory, { withFileTypes: true })) {
		const file = path.join(relative, entry.name);
		const from = path.join(directory, entry.name);
		const to = path.join(preview, file);
		if (entry.isDirectory()) {
			await mkdir(to);
			await transformTree(file);
		} else if (entry.isFile() && file.endsWith('.js')) {
			const { code } = await transformAsync(await readFile(from, 'utf8'), {
				filename: from,
				babelrc: false,
				configFile: false,
				compact: true,
				presets: [[presetEnv, { targets: { edge: '18' }, modules: 'systemjs', bugfixes: true }]]
			});
			await writeFile(to, code + '\n');
		} else if (entry.isFile() && !file.endsWith('.map')) {
			await cp(from, to);
		}
	}
}

await transformTree();

const startup = `<script>
(function () {
	var mount = document.currentScript.parentNode;
	var modern = ${JSON.stringify(script[1]).replaceAll('<', '\\u003c')};
	var isEdgeHTML = /\\bEdge\\//.test(navigator.userAgent);
	function showError(message) {
		var text = document.createElement('p');
		text.setAttribute('role', 'alert');
		text.appendChild(document.createTextNode(message));
		mount.appendChild(text);
	}
	function load(url) {
		return new Promise(function (resolve, reject) {
			var tag = document.createElement('script');
			tag.src = url;
			tag.onload = resolve;
			tag.onerror = function () { reject(new Error('Could not load ' + url)); };
			document.head.appendChild(tag);
		});
	}
	if (document.documentMode || typeof Proxy !== 'function') {
		showError('MAXiCom BMS requires Microsoft Edge outside Internet Explorer mode.');
		return;
	}
	if (!isEdgeHTML) {
		var tag = document.createElement('script');
		tag.text = modern;
		mount.appendChild(tag);
		return;
	}
	window.${key} = { base: '' };
	load('${prefix}polyfills.js').then(function () {
		return load('${prefix}resize-observer.js');
	}).then(function () {
		return load('${prefix}dom.js');
	}).then(function () {
		return load('${prefix}system.js');
	}).then(function () {
		// Vite expects native import.meta.resolve to return a string synchronously.
		System.createContext = function (parentUrl) {
			return { url: parentUrl, resolve: function (name) { return System.resolve(name, parentUrl); } };
		};
		return Promise.all([System.import(${JSON.stringify(legacyEntries[0])}), System.import(${JSON.stringify(legacyEntries[1])})]);
	}).then(function (modules) {
		return modules[0].start(modules[1], mount);
	}).catch(function (error) {
		showError('BMS EdgeHTML preview failed to start. ' + error.message);
		console.error(error);
	});
})();
</script>`;
await writeFile(path.join(destination, 'index.html'), html.replace(script[0], () => startup));
console.log(`EdgeHTML preview ready in ${destination}`);
