<script lang="ts">
	import { Check, RefreshCw, Server } from '@lucide/svelte';
	import { onMount } from 'svelte';
	import BmsIec104PointMap from './BmsIec104PointMap.svelte';
	import {
		getBmsIec104Server,
		updateBmsIec104Server,
		type BmsIec104ServerState
	} from '$lib/services/bms-iec104-server';

	let { canConfigure }: { canConfigure: boolean } = $props();

	let server = $state<BmsIec104ServerState>();
	let enabled = $state(false);
	let tcpPort = $state<number>();
	let loading = $state(false);
	let saving = $state(false);
	let readError = $state('');
	let saveError = $state('');
	let notice = $state('');
	let mounted = false;

	const dirty = $derived(server !== undefined &&
		(enabled !== server.enabled || tcpPort !== server.tcpPort));
	const retry = $derived(!dirty && server?.enabled && server.status === 'ERROR');
	const status = $derived(readError ? 'Status unavailable' : server?.status ?? 'Loading…');

	function apply(value: BmsIec104ServerState, preserveDraft = false) {
		server = value;
		if (!preserveDraft) {
			enabled = value.enabled;
			tcpPort = value.tcpPort;
		}
	}

	async function refresh() {
		if (loading || saving) return;
		loading = true;
		try {
			const next = await getBmsIec104Server();
			if (!mounted) return;
			apply(next, dirty);
			readError = '';
		} catch (cause) {
			if (mounted) readError = cause instanceof Error ? cause.message : 'Unable to load the IEC 104 server.';
		} finally {
			loading = false;
		}
	}

	async function save(event: SubmitEvent) {
		event.preventDefault();
		if (!canConfigure || !server || (!dirty && !retry) || saving || loading || readError || tcpPort === undefined) return;
		saveError = '';
		notice = '';
		saving = true;
		try {
			const updated = await updateBmsIec104Server({ enabled, tcpPort });
			if (!mounted) return;
			apply(updated);
			notice = updated.status === 'ERROR'
				? 'Configuration saved. The listener could not start.'
				: 'IEC 104 server configuration saved.';
		} catch (cause) {
			if (mounted) saveError = cause instanceof Error ? cause.message : 'Unable to save the IEC 104 server.';
		} finally {
			saving = false;
		}
	}

	onMount(() => {
		mounted = true;
		void refresh();
		const timer = window.setInterval(() => void refresh(), 5000);
		return () => {
			mounted = false;
			window.clearInterval(timer);
		};
	});
</script>

<section class="page" data-idle-return-blocked={saving || dirty}>
	<header class="head">
		<span><Server size={21} /></span>
		<div>
			<h2>IEC 104 Server</h2>
			<p>Publish battery string measurements and alarms to SCADA.</p>
		</div>
	</header>

	<form class="panel connection" aria-labelledby="iec104-connection-heading" onsubmit={save}>
		<header>
			<div class="title">
				<span><Server size={18} /></span>
				<div>
					<h3 id="iec104-connection-heading">BMS IEC 104 Server</h3>
					<p>Accept SCADA connections over TCP.</p>
				</div>
			</div>
			<span class="status" class:active={status === 'ACTIVE'} class:failed={status === 'ERROR' || !!readError}>
				{status}
			</span>
		</header>
		<div class="body">
			{#if readError}<p class="error" role="alert">{readError}</p>{/if}
			{#if !server && !readError}
				<p class="message">Loading authoritative server configuration…</p>
			{/if}
			{#if server}
				{#if saveError}<p class="error" role="alert">{saveError}</p>{/if}
				{#if server.error && !readError}<p class="error" role="alert">{server.error}</p>{/if}
				{#if notice}<p class="notice" role="status"><Check size={15} />{notice}</p>{/if}
				<fieldset disabled={!canConfigure || saving}>
					<label class="toggle">
						<input type="checkbox" bind:checked={enabled} />
						Enable IEC 104 server
					</label>
					<div class="grid">
						<label>
							Listen port
							<input type="number" min="1" max="65535" bind:value={tcpPort} required />
						</label>
					</div>
				</fieldset>
				{#if !readError}
					<div class="summary"><span>Connected SCADA clients</span><strong>{server.clientCount}</strong></div>
				{/if}
			{/if}
		</div>
		<footer>
			<button type="button" class="secondary" disabled={loading || saving} onclick={refresh}>
				<RefreshCw size={15} /> Refresh
			</button>
			{#if canConfigure && server}
				{#if dirty}
					<button type="button" class="secondary" disabled={saving} onclick={() => server && apply(server)}>
						Discard changes
					</button>
				{/if}
				<button type="submit" class="primary" disabled={(!dirty && !retry) || saving || loading || !!readError}>
					{saving ? 'Saving…' : retry ? 'Retry listener' : 'Save configuration'}
				</button>
			{/if}
		</footer>
	</form>

	{#if server}
		<BmsIec104PointMap points={server.pointMap} />
	{/if}
</section>

<style>
	.page { animation: enter .18s ease-out; }
	.head { display: flex; align-items: center; gap: 11px; margin-bottom: 18px; }
	.head > span, .title > span { display: grid; place-items: center; flex: none; }
	.head > span { width: 38px; height: 38px; border-radius: 10px; color: #2653ba; background: #eaf0ff; }
	.head h2 { margin: 0; color: #172b4d; font-size: 24px; font-weight: 500; }
	.head p { margin: 6px 0 0; color: #718096; font-size: 15px; }
	@keyframes enter { from { opacity: 0; transform: translateY(4px); } }

	.panel { min-width: 0; margin-top: 16px; border: 1px solid #e1e7f0; border-radius: 12px; background: #fff; overflow: hidden; }
	.panel > header { display: flex; align-items: center; justify-content: space-between; gap: 16px; padding: 18px 20px; border-bottom: 1px solid #e8edf5; }
	.title { display: flex; align-items: center; gap: 11px; }
	.title > span { width: 34px; height: 34px; border-radius: 9px; color: #2454b6; background: #edf3ff; }
	.panel h3 { margin: 0; color: #263858; font-size: 16px; font-weight: 500; }
	.panel header p { margin: 4px 0 0; color: #7b879a; font-size: 13px; }
	.status { flex: none; padding: 5px 9px; border-radius: 12px; color: #65738b; background: #eef1f5; font-size: 11px; font-weight: 500; }
	.status.active { color: #28784e; background: #eaf8ef; }
	.status.failed { color: #b42318; background: #fff1f0; }

	.body { padding: 18px 20px; }
	.message { margin: 0; padding: 22px 0; text-align: center; color: #718096; }
	.error, .notice { margin: 0 0 13px; padding: 10px 12px; border-radius: 7px; font-size: 13px; overflow-wrap: anywhere; }
	.error { border: 1px solid #f3cac6; color: #b42318; background: #fff1f0; }
	.notice { display: flex; align-items: center; gap: 7px; border: 1px solid #cae7d5; color: #28784e; background: #f2fbf5; }
	fieldset { min-width: 0; margin: 0; padding: 0; border: 0; }
	.toggle { display: flex; align-items: center; gap: 9px; color: #33435e; font-size: 14px; }
	.toggle input { width: 17px; height: 17px; }
	.grid { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 14px; margin-top: 16px; }
	.grid label { display: grid; align-content: start; gap: 6px; color: #536078; font-size: 13px; }
	.grid input { box-sizing: border-box; width: 100%; min-width: 0; height: 39px; padding: 0 10px; border: 1px solid #d7dfeb; border-radius: 7px; color: #273853; background: #fff; font: inherit; }
	.grid input:disabled { background: #f7f9fc; }
	.summary { display: flex; justify-content: space-between; gap: 12px; margin-top: 16px; padding: 11px 12px; border-radius: 8px; color: #536078; background: #f7f9fc; font-size: 12px; }
	.summary strong { font-weight: 500; }

	.panel > footer { display: flex; justify-content: flex-end; flex-wrap: wrap; gap: 8px; padding: 12px 20px; border-top: 1px solid #edf0f4; }
	.primary, .secondary { display: inline-flex; align-items: center; gap: 7px; min-height: 38px; padding: 0 13px; border: 1px solid transparent; border-radius: 7px; font: inherit; font-size: 13px; cursor: pointer; }
	.primary { color: #fff; background: #1749ad; }
	.secondary { border-color: #d7dfeb; color: #43536e; background: #fff; }
	button:disabled { opacity: .55; cursor: default; }

	@media (max-width: 680px) {
		.grid { grid-template-columns: 1fr; }
		.panel > header { align-items: flex-start; flex-direction: column; }
		.body { padding: 16px; }
		.panel > footer { flex-direction: column; }
		.panel > footer button { justify-content: center; width: 100%; }
	}
</style>
