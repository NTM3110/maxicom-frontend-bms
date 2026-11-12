export type IdleReturnSettings = { enabled: boolean; minutes: number };

export function watchIdleReturn(minutes: number, isProtected: () => boolean, returnToMonitoring: () => void) {
	const delay = minutes * 60_000;
	let lastActivity = Date.now();
	let deferred = false;

	function activity() {
		lastActivity = Date.now();
	}

	function check() {
		if (document.hidden) return;
		const now = Date.now();
		if (deferred || now - lastActivity >= delay) {
			if (isProtected()) {
				deferred = true;
				return;
			}
			const shouldReturn = !deferred;
			deferred = false;
			lastActivity = now;
			if (shouldReturn) returnToMonitoring();
		}
	}

	const events = ['pointerdown', 'touchstart', 'keydown', 'wheel', 'scroll'] as const;
	for (const event of events) window.addEventListener(event, activity, { capture: true, passive: true });
	document.addEventListener('visibilitychange', check);
	const timer = window.setInterval(check, 500);
	return () => {
		window.clearInterval(timer);
		document.removeEventListener('visibilitychange', check);
		for (const event of events) window.removeEventListener(event, activity, true);
	};
}
