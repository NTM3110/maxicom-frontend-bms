<script lang="ts">
	import { onMount } from 'svelte';
	import { deleteExpiredBmsHistory, getBmsHistoryRetention, saveBmsHistoryRetention, type BmsHistoryRetention } from '$lib/services/bms-api';

	let retention = $state<BmsHistoryRetention | null>(null);
	let enabled = $state(false);
	let days = $state(180);
	let pending = $state(false);
	let error = $state('');
	let dirty = $derived(!!retention && (retention.enabled !== enabled || retention.days !== days));

	async function request(operation: () => Promise<BmsHistoryRetention>) {
		pending = true;
		error = '';
		try {
			retention = await operation();
			enabled = retention.enabled;
			days = retention.days;
		} catch (cause) {
			error = cause instanceof Error ? cause.message : 'History retention request failed.';
		} finally { pending = false; }
	}

	function save() {
		if (pending || !dirty) return;
		if (!Number.isInteger(days) || days < 1 || days > 3650) {
			error = 'Enter a whole number from 1 to 3650 days.';
			return;
		}
		void request(() => saveBmsHistoryRetention(enabled, days));
	}

	function cleanup() {
		if (pending || !retention || dirty) return;
		if (!confirm(`Delete ${retention.expiredCount} expired periodic-only operating history records?`)) return;
		void request(deleteExpiredBmsHistory);
	}

	function date(value: string | null) { return value ? new Date(value).toLocaleString() : '—'; }
	onMount(() => { void request(getBmsHistoryRetention); });
</script>

<section aria-labelledby="history-retention-heading" data-idle-return-blocked={dirty || pending}>
	<header>
		<h3 id="history-retention-heading">Periodic operating history</h3>
		<button type="button" disabled={pending || dirty} onclick={() => void request(getBmsHistoryRetention)}>Refresh</button>
	</header>
	<p>Cleanup applies to records saved only by the 30-minute schedule. Records with another reason and event evidence are retained.</p>
	{#if error}<p role="alert">{error}</p>{/if}
	{#if pending && !retention}<p>Loading history retention…</p>{/if}
	{#if retention}
		<form onsubmit={(event) => { event.preventDefault(); save(); }}>
			<label><input type="checkbox" bind:checked={enabled} disabled={pending} /> Run cleanup daily</label>
			<label>Keep records for <input type="number" min="1" max="3650" step="1" bind:value={days} required disabled={pending} /> days</label>
			<button type="submit" disabled={pending || !dirty}>Save</button>
			<button type="button" disabled={pending || !dirty} onclick={() => {
				if (retention) { enabled = retention.enabled; days = retention.days; }
			}}>Cancel</button>
		</form>
		<p>Next scheduled cleanup {date(retention.nextRunAt)} · {retention.expiredCount} expired</p>
		{#if retention.lastRunAt}<p>Last cleanup {date(retention.lastRunAt)} · {retention.deleted} deleted</p>{/if}
		<button class="danger" type="button" disabled={pending || dirty || !retention.expiredCount} onclick={cleanup}>Delete expired history</button>
	{/if}
</section>

<style>
	section { margin-top:16px; padding:18px; background:white; border:1px solid #e1e7f0; border-radius:10px; color:#344861; }
	header, form, label { display:flex; align-items:center; flex-wrap:wrap; gap:10px; }
	header { justify-content:space-between; }
	h3 { margin:0; }
	input[type=number] { width:5rem; padding:5px; }
	button { padding:6px 10px; color:#1749ad; background:#f2f7ff; border:1px solid #d3dff2; border-radius:6px; cursor:pointer; }
	button:disabled { opacity:.5; cursor:default; }
	.danger { color:#9e2a25; background:#fff5f3; border-color:#f1d0cd; }
	[role=alert] { color:#9e2a25; }
</style>
