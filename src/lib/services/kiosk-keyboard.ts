import type { BmsKeyboardAction } from './bms-api';

type Notify = (action: BmsKeyboardAction, timeoutMs: number) => Promise<void>;
type ForceRequest = { resolve: () => void; reject: (reason: unknown) => void };
let forceRequest: (() => Promise<void>) | undefined;

/** Explicit logo intent shares ordering with automatic input/hide commands. */
export function forceOpenKioskKeyboard(): Promise<void> {
	return forceRequest ? forceRequest() : Promise.reject(new Error('Keyboard controls are not ready. Try again.'));
}

function actionFor(target: Element): BmsKeyboardAction | null {
	if (target instanceof HTMLInputElement || target instanceof HTMLTextAreaElement) {
		if (target.disabled || target.readOnly) return null;
		if (['numeric', 'decimal', 'tel'].includes(target.inputMode.toLowerCase())) return 'dialer';
		if (target instanceof HTMLTextAreaElement) return 'normal';
		if (['number', 'tel'].includes(target.type)) return 'dialer';
		return ['text', 'password', 'search', 'email', 'url'].includes(target.type) ? 'normal' : null;
	}
	return target instanceof HTMLElement && target.isContentEditable ? 'normal' : null;
}

/** Touch intent owns visibility; Wayland focus changes must never close the keyboard. */
export function attachKioskKeyboard(notify: Notify, forceOpen: () => Promise<void> = () => notify('normal', 3500)): (() => void) {
	const local = ['localhost', '127.0.0.1', '[::1]', '::1'].includes(window.location.hostname.toLowerCase());
	let active: Element | null = null;
	let pending: BmsKeyboardAction | null = null;
	let pendingForce: ForceRequest | null = null;
	let forcePromise: Promise<void> | undefined;
	let running = false;
	let disposed = false;
	let hideTimer: ReturnType<typeof setTimeout> | undefined;

	async function flush() {
		if (running || disposed) return;
		running = true;
		try {
			while ((pending || pendingForce) && !disposed) {
				if (pendingForce) {
					const request = pendingForce;
					pendingForce = null;
					try { await forceOpen(); request.resolve(); } catch (cause) { request.reject(cause); }
					continue;
				}
				const action = pending;
				pending = null;
				// Replace intermediate queued requests with the latest touch intent.
				if (!action || (action !== 'hide' && !active?.isConnected)) continue;
				try { await notify(action, 3500); } catch { /* Retry on the next touch. */ }
			}
		} finally { running = false; }
	}

	const requestForce = () => {
		if (forcePromise) return forcePromise;
		clearTimeout(hideTimer);
		hideTimer = undefined;
		active = null;
		pending = null;
		forcePromise = new Promise<void>((resolve, reject) => { pendingForce = { resolve, reject }; })
			.finally(() => { forcePromise = undefined; });
		void flush();
		return forcePromise;
	};
	forceRequest = requestForce;

	function hideLater() {
		if (hideTimer !== undefined) return;
		hideTimer = setTimeout(() => {
			hideTimer = undefined;
			active = null;
			pending = 'hide';
			void flush();
		}, 200);
	}

	function pointerDown(event: PointerEvent) {
		if (event.button !== 0 || !(event.target instanceof Element)) return;
		if (event.target.closest('[data-keyboard-force-open]')) {
			clearTimeout(hideTimer); hideTimer = undefined; active = null; pending = null;
			return;
		}
		let editable = event.target.closest('input, textarea, [contenteditable]');
		// Clicking the caption of a form field expresses the same input intent.
		if (!editable) editable = event.target.closest('label')?.control ?? null;
		const action = editable ? actionFor(editable) : null;
		if (action) {
			clearTimeout(hideTimer);
			hideTimer = undefined;
			active = editable;
			pending = action;
			void flush();
		} else if (active) hideLater();
	}

	const observer = new MutationObserver(() => {
		// Closing a dialog or changing route can remove an input without a click.
		if (active && !active.isConnected) hideLater();
	});
	if (local) {
		observer.observe(document.body, { childList: true, subtree: true });
		document.addEventListener('pointerdown', pointerDown, true);
	}
	return () => {
		disposed = true;
		if (forceRequest === requestForce) forceRequest = undefined;
		pendingForce?.reject(new Error('Keyboard controls were closed.'));
		pendingForce = null;
		pending = null;
		clearTimeout(hideTimer);
		observer.disconnect();
		document.removeEventListener('pointerdown', pointerDown, true);
	};
}
