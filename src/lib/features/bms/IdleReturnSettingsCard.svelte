<script lang="ts">
	import { Clock3 } from '@lucide/svelte';
	import Card from './MaintenanceCard.svelte';
	import { saveBmsIdleReturnSettings } from '$lib/services/bms-api';
	import type { IdleReturnSettings } from '$lib/services/bms-idle-return';

	let { settings, onSaved }: { settings: IdleReturnSettings; onSaved: (value: IdleReturnSettings) => void } = $props();
	let edited = $state<IdleReturnSettings | null>(null);
	let saving = $state(false);
	let error = $state('');
	let saved = $state(false);
	let enabled = $derived(edited?.enabled ?? settings.enabled);
	let minutes = $derived(edited?.minutes ?? settings.minutes);

	async function save() {
		if (!edited || saving) return;
		if (!Number.isInteger(minutes) || minutes < 1 || minutes > 1440) {
			error = 'Enter a whole number from 1 to 1440 minutes.';
			return;
		}
		saving = true;
		error = '';
		saved = false;
		try {
			onSaved(await saveBmsIdleReturnSettings({ enabled, minutes }));
			edited = null;
			saved = true;
		} catch (cause) {
			error = cause instanceof Error ? cause.message : 'Could not save the idle timeout.';
		} finally {
			saving = false;
		}
	}
</script>

<Card icon={Clock3} title="Return to Battery Monitoring" text="Return to the monitoring overview after the selected time without activity.">
	<form data-idle-return-blocked={!!edited || saving} onsubmit={(event) => { event.preventDefault(); void save(); }}>
        <label class="toggle-row">
            <span class="toggle-copy">
                <span class="field-title">Enable automatic return</span>
                <span class="field-hint">Go back to Battery Monitoring when inactive.</span>
            </span>
            <input class="toggle-input" type="checkbox" role="switch" checked={enabled} disabled={saving}
                onchange={(event) => edited = { enabled: event.currentTarget.checked, minutes }} />
            <span class="toggle-track" aria-hidden="true"></span>
        </label>
        <label class="timeout-field">
            <span class="field-title">Idle time</span>
            <span class="number-control">
                <input type="number" min="1" max="1440" step="1" value={minutes} required disabled={saving}
                    aria-describedby="idle-return-range"
                    oninput={(event) => edited = { enabled, minutes: event.currentTarget.valueAsNumber }} />
                <span class="unit" aria-hidden="true">minutes</span>
            </span>
        </label>
        <p class="field-hint" id="idle-return-range">Choose from 1 to 1440 minutes.</p>
        <div class="form-actions">
            <button class="primary" type="submit" disabled={!edited || saving}>{saving ? 'Saving…' : 'Save'}</button>
            <button class="secondary" type="button" disabled={!edited || saving} onclick={() => { edited = null; error = ''; }}>Cancel</button>
        </div>
        {#if error}<p class="feedback error" role="alert">{error}</p>{/if}
        {#if saved && !edited}<p class="feedback success" role="status">{settings.enabled ? `Saved · ${settings.minutes} min` : 'Saved · Disabled'}</p>{/if}
	</form>
</Card>

<style>
    form { display: grid; gap: 12px; width: 100%; min-width: 0; color: #34465f; font: inherit; font-size: 14px; }
    .toggle-row { position: relative; display: flex; align-items: center; gap: 16px; justify-content: space-between; cursor: pointer; }
    .toggle-copy { display: grid; gap: 5px; min-width: 0; }
    .field-title { font-weight: 500; line-height: 1.4; }
    .field-hint { margin: 0; color: #7d899b; font-size: 13px; line-height: 1.5; }
    .toggle-input { position: absolute; right: 0; width: 42px; height: 24px; margin: 0; opacity: 0; cursor: pointer; }
    .toggle-track { flex: 0 0 42px; height: 24px; border: 1px solid #b9c5d8; border-radius: 20px; background: #dbe2ed; transition: background .15s, border-color .15s; pointer-events: none; }
    .toggle-track::after { content: ''; display: block; width: 18px; height: 18px; margin: 2px; border-radius: 50%; background: white; box-shadow: 0 1px 3px #233a5a33; transition: transform .15s; }
    .toggle-input:checked + .toggle-track { background: #1d4db6; border-color: #1d4db6; }
    .toggle-input:checked + .toggle-track::after { transform: translateX(18px); }
    .toggle-input:focus-visible + .toggle-track { outline: 3px solid #abc4ff; outline-offset: 3px; }
    .toggle-input:disabled + .toggle-track { opacity: .55; }
    .timeout-field { display: grid; gap: 7px; margin-top: 4px; }
    .number-control { display: flex; align-items: center; width: 100%; max-width: 260px; overflow: hidden; border: 1px solid #d7e1f0; border-radius: 7px; background: #fff; }
    .number-control:focus-within { border-color: #315db7; box-shadow: 0 0 0 3px #315db71a; }
    .number-control input { min-width: 0; width: 100%; min-height: 40px; padding: 9px 12px; border: 0; outline: none; color: #34465f; background: transparent; font: inherit; font-size: 14px; }
    .number-control input:disabled { background: #f5f7fb; color: #8290a5; }
    .unit { align-self: stretch; display: flex; align-items: center; padding: 0 12px; border-left: 1px solid #e1e7f0; color: #718096; background: #f5f7fb; font-size: 14px; }
    .form-actions { display: flex; flex-wrap: wrap; gap: 8px; padding-top: 4px; }
    button { min-height: 38px; min-width: 82px; padding: 8px 16px; border: 1px solid transparent; border-radius: 7px; font: inherit; font-size: 14px; font-weight: 500; cursor: pointer; transition: background .15s; }
    button.primary { background: #1d4db6; color: #fff; }
    button.primary:hover:not(:disabled) { background: #173e94; }
    button.secondary { background: #fff; border-color: #d7e1f0; color: #4b5e7c; }
    button.secondary:hover:not(:disabled) { background: #f3f6fc; }
    button:focus-visible { outline: 3px solid #abc4ff; outline-offset: 2px; }
    button:disabled { opacity: .5; cursor: not-allowed; }
    .feedback { margin: 0; padding: 9px 11px; border-radius: 7px; font-size: 14px; line-height: 1.5; overflow-wrap: anywhere; }
    .error { color: #b42318; background: #fff1f0; }
    .success { color: #247746; background: #edf9f1; }
    @media (prefers-reduced-motion: reduce) { .toggle-track, .toggle-track::after, button { transition: none; } }
</style>
