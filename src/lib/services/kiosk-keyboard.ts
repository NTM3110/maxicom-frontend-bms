import type { BmsKeyboardAction } from './bms-api';

type Notify = (action: BmsKeyboardAction, timeoutMs: number) => Promise<void>;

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
export function attachKioskKeyboard(notify: Notify): (() => void) | undefined {
	if (!['localhost', '127.0.0.1', '[::1]', '::1'].includes(window.location.hostname.toLowerCase())) return;
	let active: Element | null = null;
	let pending: BmsKeyboardAction | null = null;
	let running = false;
	let disposed = false;
	let hideTimer: ReturnType<typeof setTimeout> | undefined;

	async function flush() {
		if (running || disposed) return;
		running = true;
		try {
			while (pending && !disposed) {
				const action = pending;
				pending = null;
				// Replace intermediate queued requests with the latest touch intent.
				if (action !== 'hide' && !active?.isConnected) continue;
				try { await notify(action, 3500); } catch { /* Retry on the next touch. */ }
			}
		} finally { running = false; }
	}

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
	observer.observe(document.body, { childList: true, subtree: true });
	document.addEventListener('pointerdown', pointerDown, true);
	return () => {
		disposed = true;
		pending = null;
		clearTimeout(hideTimer);
		observer.disconnect();
		document.removeEventListener('pointerdown', pointerDown, true);
	};
}
