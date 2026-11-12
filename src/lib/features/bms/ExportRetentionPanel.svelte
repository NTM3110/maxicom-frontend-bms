<script lang="ts">
	import { onMount } from 'svelte';
	import { deleteExpiredBmsExports, getBmsExportRetention, saveBmsExportRetention, type BmsExportRetention } from '$lib/services/bms-api';

	let retention = $state<BmsExportRetention | null>(null);
	let enabled = $state(false);
	let days = $state(30);
	let loading = $state(true);
	let pending = $state(false);
	let error = $state('');
	let notice = $state('');
	let dirty = $derived(!!retention && (retention.enabled !== enabled || retention.days !== days));

	function apply(value: BmsExportRetention) {
		retention = value;
		enabled = value.enabled;
		days = value.days;
	}

	async function reload() {
		loading = true;
		error = '';
		try { apply(await getBmsExportRetention()); }
		catch (cause) { error = cause instanceof Error ? cause.message : 'Unable to load export retention.'; }
		finally { loading = false; }
	}

	async function save() {
		if (pending || !dirty) return;
		if (!Number.isInteger(days) || days < 1 || days > 3650) {
			error = 'Enter a whole number from 1 to 3650 days.';
			return;
		}
		await submit(() => saveBmsExportRetention(enabled, days), 'Export retention saved.');
	}

	async function cleanup() {
		if (pending || !retention || dirty) return;
		if (!confirm(`Delete the ${retention.expiredCount} measurement exports older than the saved retention of ${retention.days} days?`)) return;
		await submit(deleteExpiredBmsExports, 'Export cleanup completed.');
	}

	async function submit(request: () => Promise<BmsExportRetention>, message: string) {
		pending = true;
		notice = '';
		error = '';
		try {
			apply(await request());
			notice = message;
		} catch (cause) {
			error = cause instanceof Error ? cause.message : 'Export retention request failed.';
		} finally { pending = false; }
	}

	function date(value?: string | null) { return value ? new Date(value).toLocaleString() : '—'; }
	onMount(() => { void reload(); });
</script>

<section aria-labelledby="export-retention-heading" data-idle-return-blocked={dirty || pending}>
	<header><h3 id="export-retention-heading">Measurement export files</h3>
		<button type="button" onclick={reload} disabled={loading || pending || dirty}>Refresh</button>
	</header>
	{#if error}<p role="alert">{error}</p>{/if}
	{#if notice}<p role="status">{notice}</p>{/if}
	{#if loading}<p>Loading export files…</p>{/if}
	{#if retention}
		<form onsubmit={(event) => { event.preventDefault(); void save(); }}>
			<label><input type="checkbox" bind:checked={enabled} disabled={pending} /> Run cleanup daily</label>
			<label>Keep files for <input type="number" bind:value={days} min="1" max="3650" step="1" required disabled={pending} /> days</label>
			<button type="submit" disabled={!dirty || pending}>Save</button>
			<button type="button" disabled={!dirty || pending} onclick={() => { if (retention) apply(retention); }}>Cancel</button>
		</form>
		<p>Next scheduled cleanup {date(retention.nextRunAt)} · {retention.expiredCount} expired</p>
		{#if retention.lastRunAt}
			<p>Last cleanup {date(retention.lastRunAt)} · {retention.deleted} deleted · {retention.skipped} skipped · {retention.failed} failed</p>
		{/if}
		<div class="table-scroll"><table>
			<thead><tr><th scope="col">File</th><th scope="col">String</th><th scope="col">Format</th><th scope="col">Created</th><th scope="col">Size</th><th scope="col">Retention</th></tr></thead>
			<tbody>
				{#each retention.files as file (file.filename)}
					<tr><td>{file.filename}</td><td>str{file.stringIndex}</td><td>{file.format.toUpperCase()}</td>
						<td>{date(file.createdAt)}</td><td>{file.bytes.toLocaleString()} B</td><td>{file.expired ? 'Expired' : 'Current'}</td></tr>
				{:else}<tr><td colspan="6">No retained measurement exports.</td></tr>{/each}
			</tbody>
		</table></div>
		<button class="danger" type="button" onclick={cleanup} disabled={pending || dirty}>Delete expired exports</button>
	{/if}
</section>

<style>
	section { padding:18px; background:white; border:1px solid #e1e7f0; border-radius:10px; color:#344861; }
	header, form, label { display:flex; align-items:center; flex-wrap:wrap; gap:10px; }
	header { justify-content:space-between; margin-bottom:14px; }
	h3 { margin:0; }
	input[type=number] { width:5rem; padding:5px; }
	button { padding:6px 10px; color:#1749ad; background:#f2f7ff; border:1px solid #d3dff2; border-radius:6px; cursor:pointer; }
	button:disabled { opacity:.5; cursor:default; }
	.danger { margin-top:12px; color:#9e2a25; background:#fff5f3; border-color:#f1d0cd; }
	.table-scroll { overflow-x:auto; }
	table { width:100%; border-collapse:collapse; }
	td, th { padding:8px; text-align:left; border-bottom:1px solid #e2e8f1; }
	[role=alert] { color:#9e2a25; }
</style>
