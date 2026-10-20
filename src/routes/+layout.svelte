<script lang="ts">
	import { onMount } from 'svelte';
	import { notifyBmsKeyboard, type BmsKeyboardAction } from '$lib/services/bms-api';

	let { children } = $props();
	let keyboardRequest = Promise.resolve();
	let keyboardMode: Exclude<BmsKeyboardAction, 'hide'> | null = null;

	function keyboardActionFor(target: EventTarget | null): Exclude<BmsKeyboardAction, 'hide'> | null {
		if (target instanceof HTMLInputElement) {
			if (target.disabled || target.readOnly) return null;
			const inputMode = (target.inputMode || target.getAttribute('inputmode') || '').toLowerCase();
			if (['numeric', 'decimal', 'tel'].includes(inputMode)
				|| ['number', 'tel'].includes(target.type.toLowerCase())) return 'dialer';
			return ['text', 'password', 'search', 'email', 'url'].includes(target.type.toLowerCase())
				? 'normal' : null;
		}
		if (target instanceof HTMLTextAreaElement) {
			if (target.disabled || target.readOnly) return null;
			return ['numeric', 'decimal', 'tel'].includes(target.inputMode.toLowerCase())
				? 'dialer' : 'normal';
		}
		if (target instanceof HTMLElement && target.isContentEditable) return 'normal';
		return null;
	}

	function requestKeyboard(action: BmsKeyboardAction, touchedElement?: Element): void {
		// Keep touch commands in order. A queued open is discarded if navigation
		// has removed its input from the page.
		keyboardRequest = keyboardRequest.catch(() => undefined).then(async () => {
			if (action !== 'hide' && !touchedElement?.isConnected) return;
			if (action !== 'hide' && keyboardMode === action) return;
			// The controller may spend up to one second stopping an old wvkbd.
			await notifyBmsKeyboard(action, action === 'hide' ? 1000 : 3500);
			keyboardMode = action === 'hide' ? null : action;
		}).catch(() => {
			keyboardMode = null;
			// Physical keyboard and ordinary browser use remain available when the
			// appliance keyboard service is absent or the backend is still starting.
		});
	}

	onMount(() => {
		// The appliance kiosk loads localhost. Remote browsers should use their own
		// keyboard and must not open the physical keyboard on the appliance.
		if (!['localhost', '127.0.0.1', '[::1]', '::1'].includes(window.location.hostname.toLowerCase())) return;

		const pointerDown = (event: PointerEvent) => {
			if (event.button !== 0 || !(event.target instanceof Element)) return;
			const editable = event.target.closest('input, textarea, [contenteditable]');
			if (!editable) return;
			const action = keyboardActionFor(editable);
			if (action) requestKeyboard(action, editable);
		};
		const focusOut = (event: FocusEvent) => {
			const next = event.relatedTarget;
			// A Wayland keyboard touch may temporarily blur Chromium without a
			// related target. Keep the keyboard alive in that case; hide it only
			// when focus definitely moved to a non-editable browser control.
			if (!next || next === document || keyboardActionFor(next)) return;
			requestKeyboard('hide');
		};
		document.addEventListener('pointerdown', pointerDown);
		document.addEventListener('focusout', focusOut);
		return () => {
			document.removeEventListener('pointerdown', pointerDown);
			document.removeEventListener('focusout', focusOut);
		};
	});
</script>

<svelte:head>
	<title>MAXiCom</title>
	<meta name="description" content="MAXiCom energy management platform" />
</svelte:head>

{@render children()}
