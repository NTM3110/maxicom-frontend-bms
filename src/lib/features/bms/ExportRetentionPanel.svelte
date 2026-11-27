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
    <header>
        <div><h3 id="export-retention-heading">Measurement export files</h3><p class="description">Manage saved measurement exports and their retention period.</p></div>
        <button type="button" onclick={reload} disabled={loading || pending || dirty}>Refresh</button>
    </header>
    {#if error}<p class="feedback error" role="alert">{error}</p>{/if}
    {#if notice}<p class="feedback success" role="status">{notice}</p>{/if}
    {#if loading}<p class="loading" role="status">Loading export files…</p>{/if}
    {#if retention}
        <form onsubmit={(event) => { event.preventDefault(); void save(); }}>
            <label class="toggle-row">
                <span class="toggle-copy"><span class="field-title">Run cleanup daily</span><span class="hint">Automatically remove expired files.</span></span>
                <input class="toggle-input" type="checkbox" role="switch" bind:checked={enabled} disabled={pending} />
                <span class="toggle-track" aria-hidden="true"></span>
            </label>
            <label class="retention-field">
                <span class="field-title">Keep files for</span>
                <span class="number-control"><input type="number" bind:value={days} min="1" max="3650" step="1" required disabled={pending} aria-describedby="export-days-range" /><span class="unit" aria-hidden="true">days</span></span>
                <span class="hint" id="export-days-range">1–3650 days</span>
            </label>
            <div class="form-actions">
                <button class="primary" type="submit" disabled={!dirty || pending}>Save</button>
                <button type="button" disabled={!dirty || pending} onclick={() => { if (retention) apply(retention); }}>Cancel</button>
            </div>
        </form>
        <div class="status-grid">
            <div class="status-item"><span class="status-label">Next scheduled cleanup</span><span class="status-value">{date(retention.nextRunAt)}</span><span class="status-detail">{retention.enabled ? 'Daily cleanup enabled' : 'Daily cleanup disabled'}</span></div>
            <div class="status-item"><span class="status-label">Expired files</span><span class:expired={retention.expiredCount > 0} class="badge">{retention.expiredCount.toLocaleString()} expired</span><span class="status-detail">Based on the saved {retention.days}-day retention</span></div>
            <div class="status-item"><span class="status-label">Last cleanup</span><span class="status-value">{date(retention.lastRunAt)}</span>
                {#if retention.lastRunAt}<span class="status-detail">{retention.deleted} deleted · {retention.skipped} skipped · {retention.failed} failed</span>{:else}<span class="status-detail">No cleanup recorded</span>{/if}
            </div>
        </div>
        <div class="table-scroll" role="region" aria-label="Retained measurement export files"><table>
            <thead><tr><th scope="col">File</th><th scope="col">String</th><th scope="col">Format</th><th scope="col">Created</th><th scope="col">Size</th><th scope="col">Retention</th></tr></thead>
            <tbody>
                {#each retention.files as file (file.filename)}
                    <tr><td class="filename">{file.filename}</td><td>str{file.stringIndex}</td><td><span class="badge format">{file.format.toUpperCase()}</span></td>
                        <td>{date(file.createdAt)}</td><td class="size">{file.bytes.toLocaleString()} B</td><td><span class="badge" class:expired={file.expired}>{file.expired ? 'Expired' : 'Current'}</span></td></tr>
                {:else}<tr><td class="empty" colspan="6">No retained measurement exports.</td></tr>{/each}
            </tbody>
        </table></div>
        <footer><p class="hint">Only expired measurement export files are removed.</p>
            <button class="danger" type="button" onclick={cleanup} disabled={pending || dirty}>Delete expired exports</button>
        </footer>
    {/if}
</section>

<style>

    section { min-width:0; padding:20px; background:#fff; border:1px solid #e1e7f0; border-radius:11px; color:#34465f; font-size:14px; }
    header { display:flex; align-items:flex-start; justify-content:space-between; flex-wrap:wrap; gap:12px; margin-bottom:18px; }
    h3 { margin:0; color:#31415c; font-size:16px; font-weight:600; }
    .description { margin:7px 0 0; color:#718096; line-height:1.6; max-width:850px; }
    form { display:flex; align-items:center; flex-wrap:wrap; gap:18px 28px; padding:16px; border:1px solid #e5ebf4; border-radius:9px; background:#f8faff; }
    .toggle-row { position:relative; display:flex; align-items:center; justify-content:space-between; gap:20px; cursor:pointer; }
    .toggle-copy { display:grid; gap:5px; }
    .field-title { font-weight:500; }
    .hint { font-size:13px; color:#718096; line-height:1.5; }
    .toggle-input { position:absolute; right:0; width:42px; height:24px; opacity:0; margin:0; cursor:pointer; }
    .toggle-track { flex:0 0 42px; height:24px; border:1px solid #b9c5d8; border-radius:20px; background:#dbe2ed; pointer-events:none; }
    .toggle-track::after { content:''; display:block; width:18px; height:18px; margin:2px; border-radius:50%; background:#fff; box-shadow:0 1px 3px #233a5a33; transition:transform .15s; }
    .toggle-input:checked + .toggle-track { background:#1d4db6; border-color:#1d4db6; }
    .toggle-input:checked + .toggle-track::after { transform:translateX(18px); }
    .toggle-input:focus-visible + .toggle-track { outline:3px solid #abc4ff; outline-offset:3px; }
    .toggle-input:disabled + .toggle-track { opacity:.55; }
    .retention-field { display:grid; gap:7px; }
    .number-control { display:flex; align-items:center; width:180px; max-width:100%; border:1px solid #d7e1f0; border-radius:7px; overflow:hidden; background:#fff; }
    .number-control:focus-within { border-color:#315db7; box-shadow:0 0 0 3px #315db71a; }
    .number-control input { min-width:0; width:100%; min-height:40px; padding:9px 12px; border:0; outline:none; font:inherit; font-size:14px; color:#34465f; background:transparent; }
    .unit { align-self:stretch; display:flex; align-items:center; padding:0 12px; border-left:1px solid #e1e7f0; background:#f5f7fb; color:#718096; }
    .form-actions { display:flex; gap:8px; flex-wrap:wrap; align-self:flex-end; }
    button { display:inline-flex; align-items:center; justify-content:center; min-height:38px; padding:8px 14px; border:1px solid #d7e1f0; border-radius:7px; background:#fff; color:#4b5e7c; font:inherit; font-size:14px; font-weight:500; cursor:pointer; }
    button:hover:not(:disabled) { background:#f3f6fc; }
    button.primary { color:#fff; background:#1d4db6; border-color:#1d4db6; }
    button.primary:hover:not(:disabled) { background:#173e94; }
    button:disabled { opacity:.5; cursor:not-allowed; }
    button:focus-visible { outline:3px solid #abc4ff; outline-offset:2px; }
    .status-grid { display:grid; grid-template-columns:repeat(3,minmax(0,1fr)); gap:12px; margin:16px 0; }
    .status-item { display:grid; gap:7px; padding:13px 14px; border:1px solid #e5ebf4; border-radius:8px; }
    .status-label { color:#718096; font-size:13px; }
    .status-value { line-height:1.5; font-weight:500; overflow-wrap:anywhere; }
    .status-detail { color:#718096; font-size:13px; line-height:1.5; }
    .badge { display:inline-flex; align-items:center; width:fit-content; padding:4px 8px; border-radius:5px; background:#edf7f1; color:#26734c; font-size:13px; font-weight:500; }
    .badge.expired { background:#fff3df; color:#946116; }
    .badge.format { background:#eef3fd; color:#315db7; }
    footer { display:flex; align-items:center; justify-content:space-between; flex-wrap:wrap; gap:12px; padding-top:16px; }
    footer .hint { margin:0; }
    button.danger { color:#b42318; background:#fff5f4; border-color:#f4d1cd; }
    button.danger:hover:not(:disabled) { background:#ffe9e6; }
    .feedback { margin:0 0 14px; padding:10px 12px; border-radius:7px; line-height:1.5; overflow-wrap:anywhere; }
    .error { color:#b42318; background:#fff1f0; }
    .success { color:#247746; background:#edf9f1; }
    .loading { color:#718096; }
    @media(max-width:640px) { section { padding:16px; } form { align-items:stretch; flex-direction:column; gap:16px; } .toggle-row { width:100%; } .retention-field, .number-control { width:100%; } .form-actions { align-self:flex-start; } .status-grid { grid-template-columns:1fr; } footer { align-items:flex-start; flex-direction:column; } }
    @media(prefers-reduced-motion:reduce) { .toggle-track::after { transition:none; } }
    .table-scroll { overflow-x:auto; border:1px solid #e5ebf4; border-radius:8px; }
    .table-scroll:focus-visible { outline:3px solid #abc4ff; outline-offset:2px; }
    table { width:100%; min-width:780px; border-collapse:collapse; font-size:14px; }
    th, td { padding:12px 14px; text-align:left; border-bottom:1px solid #e9eef6; vertical-align:middle; line-height:1.5; }
    th { background:#f6f8fc; color:#718096; font-size:13px; font-weight:600; white-space:nowrap; }
    tr:last-child td { border-bottom:0; }
    tbody tr:hover { background:#fafbfe; }
    .filename { min-width:220px; max-width:480px; overflow-wrap:anywhere; }
    .size { white-space:nowrap; font-variant-numeric:tabular-nums; }
    .empty { text-align:center; color:#718096; padding:24px; }
</style>
