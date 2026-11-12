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
		<label><input type="checkbox" checked={enabled} disabled={saving}
			onchange={(event) => edited = { enabled: event.currentTarget.checked, minutes }} /> Enable automatic return</label>
		<label>Idle time in minutes
			<input type="number" min="1" max="1440" step="1" value={minutes} required disabled={saving}
				oninput={(event) => edited = { enabled, minutes: event.currentTarget.valueAsNumber }} />
		</label>
		<button type="submit" disabled={!edited || saving}>{saving ? 'Saving…' : 'Save'}</button>
		<button type="button" disabled={!edited || saving} onclick={() => { edited = null; error = ''; }}>Cancel</button>
		{#if error}<p role="alert">{error}</p>{/if}
		{#if saved && !edited}<p role="status">{settings.enabled ? `Saved · ${settings.minutes} min` : 'Saved · Disabled'}</p>{/if}
	</form>
</Card>

<style>
	form { display: grid; gap: 0.6rem; justify-items: start; }
	label { display: flex; align-items: center; gap: 0.5rem; }
	input[type="number"] { width: 5rem; }
	p { margin: 0; }
</style>
