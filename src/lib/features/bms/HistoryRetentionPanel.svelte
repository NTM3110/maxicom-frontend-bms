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
        <div><h3 id="history-retention-heading">Periodic operating history</h3><p class="description">Cleanup applies to records saved only by the 30-minute schedule. Records with another reason and event evidence are retained.</p></div>
        <button type="button" disabled={pending || dirty} onclick={() => void request(getBmsHistoryRetention)}>Refresh</button>
    </header>
    {#if error}<p class="feedback error" role="alert">{error}</p>{/if}
    {#if pending && !retention}<p class="loading" role="status">Loading history retention…</p>{/if}
    {#if retention}
        <form onsubmit={(event) => { event.preventDefault(); save(); }}>
            <label class="toggle-row">
                <span class="toggle-copy"><span class="field-title">Run cleanup daily</span><span class="hint">Automatically remove expired records.</span></span>
                <input class="toggle-input" type="checkbox" role="switch" bind:checked={enabled} disabled={pending} />
                <span class="toggle-track" aria-hidden="true"></span>
            </label>
            <label class="retention-field">
                <span class="field-title">Keep records for</span>
                <span class="number-control"><input type="number" bind:value={days} min="1" max="3650" step="1" required disabled={pending} aria-describedby="history-days-range" /><span class="unit" aria-hidden="true">days</span></span>
                <span class="hint" id="history-days-range">1–3650 days</span>
            </label>
            <div class="form-actions">
                <button class="primary" type="submit" disabled={!dirty || pending}>Save</button>
                <button type="button" disabled={!dirty || pending} onclick={() => { if (retention) { enabled = retention.enabled; days = retention.days; } }}>Cancel</button>
            </div>
        </form>
        <div class="status-grid">
            <div class="status-item"><span class="status-label">Next scheduled cleanup</span><span class="status-value">{date(retention.nextRunAt)}</span><span class="status-detail">{retention.enabled ? 'Daily cleanup enabled' : 'Daily cleanup disabled'}</span></div>
            <div class="status-item"><span class="status-label">Expired records</span><span class:expired={retention.expiredCount > 0} class="badge">{retention.expiredCount.toLocaleString()} expired</span><span class="status-detail">Based on the saved {retention.days}-day retention</span></div>
            <div class="status-item"><span class="status-label">Last cleanup</span><span class="status-value">{date(retention.lastRunAt)}</span>
                {#if retention.lastRunAt}<span class="status-detail">{retention.deleted} deleted</span>{:else}<span class="status-detail">No cleanup recorded</span>{/if}
            </div>
        </div>
        <footer><p class="hint">Other save reasons and event evidence remain protected.</p>
            <button class="danger" type="button" onclick={cleanup} disabled={pending || dirty || !retention.expiredCount}>Delete expired history</button>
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
    footer { display:flex; align-items:center; justify-content:space-between; flex-wrap:wrap; gap:12px; padding-top:16px; }
    footer .hint { margin:0; }
    button.danger { color:#b42318; background:#fff5f4; border-color:#f4d1cd; }
    button.danger:hover:not(:disabled) { background:#ffe9e6; }
    .feedback { margin:0 0 14px; padding:10px 12px; border-radius:7px; line-height:1.5; overflow-wrap:anywhere; }
    .error { color:#b42318; background:#fff1f0; }
    .loading { color:#718096; }
    @media(max-width:640px) { section { padding:16px; } form { align-items:stretch; flex-direction:column; gap:16px; } .toggle-row { width:100%; } .retention-field, .number-control { width:100%; } .form-actions { align-self:flex-start; } .status-grid { grid-template-columns:1fr; } footer { align-items:flex-start; flex-direction:column; } }
    @media(prefers-reduced-motion:reduce) { .toggle-track::after { transition:none; } }
    section { margin-top:16px; }
</style>
