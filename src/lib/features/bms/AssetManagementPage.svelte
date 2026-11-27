<script lang="ts">
	import { voltageRangeText } from '$lib/services/voltage-range';
	import { onMount } from 'svelte';
	import { Check, ClipboardList, Save } from '@lucide/svelte';
	import Panel from './BmsPanel.svelte';
	import BmsChangeHistory from './BmsChangeHistory.svelte';
	import Field from './BmsField.svelte';
	import Read from './BmsReadField.svelte';
	import { getBmsAssetSite, getBmsAssetString, getBmsStringTelemetry, hasBmsSession, listBmsAssetSohHistory, listBmsStrings, saveBmsAssetProfiles, updateBmsAssetEditLease, type BmsAssetStringConfiguration, type BmsAssetTestReference, type BatteryString, type BmsSohHistoryPoint, type BmsStringTelemetry } from '$lib/services/bms-api';
	import { emptyBmsDeviceProfile, emptyBmsSiteProfile, type BmsDeviceProfile, type BmsSiteProfile } from '$lib/services/bms-asset-profile';

	let { canEdit = true, onOpenReport }: {
		canEdit?: boolean;
		onOpenReport?: (stringIndex: number, eventId: number) => void;
	} = $props();
	let reference = $state<BmsAssetTestReference | null>(null);
	let configuration = $state<BmsAssetStringConfiguration | null | undefined>(null);
	let strings = $state<BatteryString[]>([]);
	let selectedIndex = $state(0);
	let telemetry = $state<BmsStringTelemetry | null>(null);
	let history = $state<BmsSohHistoryPoint[]>([]);
	let changeHistoryRefresh = $state(0);
	let site = $state<BmsSiteProfile>(emptyBmsSiteProfile());
	let device = $state<BmsDeviceProfile>(emptyBmsDeviceProfile());
	let loading = $state(true);
	let loadingDevice = $state(false);
	let saving = $state(false);
	let savedSiteForm = $state('');
	let savedDeviceForm = $state('');
	let ready = $state(false);
	let deviceReady = $state(false);
	let waitingForSession = $state(false);
	let notice = $state('');
	let error = $state('');
	let selectionVersion = 0;
	let leaseId = $state<string>();
	let editing = $derived(canEdit && !!leaseId && ready);
	let disposed = false;
	let selected = $derived(strings.find(s => s.stringIndex === Number(selectedIndex)) ?? null);
	let technical = $derived(configuration === undefined ? selected : configuration);

	onMount(() => {
		void load();
		const retry = setInterval(() => { if (waitingForSession && !loading && hasBmsSession()) void load(); }, 3000);
		const heartbeat = setInterval(async () => {
			const id = leaseId;
			if (!id) return;
			try {
				const response = await updateBmsAssetEditLease('acquire', id);
				if (!response.leaseId && leaseId === id) leaseId = undefined;
			} catch {
				if (leaseId === id) leaseId = undefined;
			}
		}, 15000);
		return () => {
			disposed = true;
			clearInterval(retry);
			clearInterval(heartbeat);
			selectionVersion++;
			if (leaseId) void updateBmsAssetEditLease('release', leaseId).catch(() => {});
		};
	});

	async function load() {
		loading = true;
		ready = false;
		error = '';
		try {
			if (!hasBmsSession()) { waitingForSession = true; throw new Error('Sign in to the BMS platform to load Asset Management.'); }
			waitingForSession = false;
			if (canEdit) {
				const response = await updateBmsAssetEditLease('acquire', leaseId);
				if (disposed) {
					if (response.leaseId) await updateBmsAssetEditLease('release', response.leaseId);
					return;
				}
				leaseId = response.leaseId;
			}
			const [siteResult, availableStrings] = await Promise.all([getBmsAssetSite(), listBmsStrings()]);
			site = { ...emptyBmsSiteProfile(), ...(siteResult.profile ?? {}) };
			savedSiteForm = JSON.stringify(site);
			strings = availableStrings;
			selectedIndex = availableStrings[0]?.stringIndex ?? 0;
			await loadDevice();
			ready = !selectedIndex || deviceReady;
		} catch (cause) {
			error = cause instanceof Error ? cause.message : 'Unable to load Asset Management from the BMS database.';
		} finally {
			loading = false;
		}
	}

	async function loadDevice() {
		const version = ++selectionVersion;
		const index = Number(selectedIndex);
		deviceReady = false;
		reference = null;
		configuration = null;
		device = emptyBmsDeviceProfile();
		history = [];
		telemetry = null;
		notice = '';
		error = '';
		if (!index) { deviceReady = true; return; }
		loadingDevice = true;
		try {
			const [asset, points, live] = await Promise.all([
				getBmsAssetString(index),
				listBmsAssetSohHistory(index),
				getBmsStringTelemetry(index).catch(() => null)
			]);
			if (version !== selectionVersion) return;
			device = { ...emptyBmsDeviceProfile(), ...(asset.profile ?? {}) };
			reference = asset.reference ?? null;
			configuration = asset.configuration;
			savedDeviceForm = JSON.stringify(device);
			history = points;
			telemetry = live;
			deviceReady = true;
		} catch (cause) {
			if (version !== selectionVersion) return;
			error = cause instanceof Error ? cause.message : 'Unable to load this string profile from the BMS database.';
		} finally {
			if (version === selectionVersion) loadingDevice = false;
		}
	}

	async function save() {
		if (!editing || !leaseId || saving || loading || loadingDevice || !ready || !deviceReady) return;
		saving = true;
		notice = '';
		error = '';
		const index = Number(selectedIndex);
		let committed = false;
		try {
			await saveBmsAssetProfiles(leaseId, { ...site }, index || undefined, index ? { ...device } : undefined);
			committed = true;
			changeHistoryRefresh++;
			const [savedSite, savedDevice, savedHistory] = await Promise.all([
				getBmsAssetSite(),
				index ? getBmsAssetString(index) : Promise.resolve(null),
				index ? listBmsAssetSohHistory(index) : Promise.resolve([])
			]);
			site = { ...emptyBmsSiteProfile(), ...(savedSite.profile ?? {}) };
			savedSiteForm = JSON.stringify(site);
			if (index === Number(selectedIndex)) {
				device = { ...emptyBmsDeviceProfile(), ...(savedDevice?.profile ?? {}) };
				reference = savedDevice?.reference ?? null;
				configuration = savedDevice ? savedDevice.configuration : null;
				savedDeviceForm = JSON.stringify(device);
				history = savedHistory;
			}
			notice = index ? 'Site and device information saved to the BMS database.' : 'Site information saved to the BMS database.';
		} catch (cause) {
			error = committed ? 'Saved to the BMS database, but the page could not reload the saved values. Reload the page to retry.' : cause instanceof Error ? cause.message : 'Unable to save Asset Management to the BMS database.';
		} finally {
			saving = false;
		}
	}
	function testValue(value: number | null | undefined, unit: string, digits = 2) {
		return value == null ? 'No data' : `${fmt(value, digits)} ${unit}`;
	}
	function chargingRange(voltage: number | null | undefined, tolerance: number | undefined) {
		if (voltage == null || tolerance == null) return 'No data';
		return `${voltage.toFixed(2)} ± ${tolerance.toFixed(2)} · ${voltageRangeText(voltage, tolerance)}`;
	}
	const fmt = (value: unknown, digits = 2) => value !== null && value !== undefined && Number.isFinite(Number(value)) ? Number(value).toFixed(digits) : 'N/A';
</script>
<section class="page" data-idle-return-blocked={saving || (ready && savedSiteForm !== JSON.stringify(site))
	|| (deviceReady && !!selectedIndex && savedDeviceForm !== JSON.stringify(device))}><div class="head"><div><h2><ClipboardList size={23}/>Asset Management</h2><p>Ownership, installation, technical configuration and battery test history.</p></div>{#if editing}<button class="primary" onclick={save} disabled={saving || loading || loadingDevice || !ready || !deviceReady || !hasBmsSession()}><Save size={16}/>{saving ? 'Saving…' : 'Save'}</button>{/if}</div>{#if canEdit && ready && !leaseId}<div class="notice">Editing is unavailable. <button onclick={load}>Reload and try again</button></div>{/if}{#if loading}<div class="notice">Loading saved Asset Management data…</div>{/if}{#if loadingDevice}<div class="notice">Loading selected string profile…</div>{/if}{#if notice}<div class="notice"><Check size={16}/>{notice}</div>{/if}{#if error}<div class="error">{error}</div>{/if}
	<div class="wide shared"><Panel title="Site information — shared by all devices"><div class="grid shared-grid"><Field readOnly={!editing} label="Owner" bind:value={site.owner}/><Field readOnly={!editing} label="Operational team" bind:value={site.operationalTeam}/><Field readOnly={!editing} label="Substation" bind:value={site.substation}/><Field readOnly={!editing} label="Geographic coordinates" bind:value={site.coordinates}/><Field readOnly={!editing} label="MAXiCom serial number" bind:value={site.maxicomSerial}/></div></Panel></div>
	<section class="device-records"><div><strong>Battery string records</strong><span>Select a string to edit only its device-specific information.</span></div><label>String ID<select bind:value={selectedIndex} disabled={saving || loading} onchange={() => void loadDevice()}><option value={0}>No string selected</option>{#each strings as s}<option value={s.stringIndex}>{s.id}</option>{/each}</select></label>{#if !hasBmsSession()}<span>Sign in to load saved profiles</span>{/if}</section>
	<div class="two">
		<Panel title="Battery identity"><div class="grid"><Field readOnly={!editing} label="DC level" bind:value={device.dcLevel}/><Field readOnly={!editing} label="Battery bank / string ID" bind:value={device.batteryBankId}/><Field readOnly={!editing || !selectedIndex || !deviceReady} label="Asset model" maxlength={160} bind:value={device.model}/></div></Panel>
		<Panel title="Technical">
			<div class="grid">
				{#if configuration === undefined}
					<Field readOnly={!editing} label="Manufacturer" bind:value={device.manufacturer}/>
				{:else}
					<Read label="Manufacturer" value={configuration?.manufacturer || 'No data'}/>
				{/if}
				<label>Technologies<select disabled={!editing} bind:value={device.technology}><option value="">Select technology</option><option>AGM</option><option>GEL</option></select></label>
				{#if configuration?.nominalCellVoltageV != null}
					<Read label="Nominal cell voltage (V)" value={testValue(configuration.nominalCellVoltageV, 'V', 1)}/>
				{/if}
				{#if configuration === undefined}
					<Field readOnly={!editing} label="Rated voltage" bind:value={device.normalVoltage}/>
				{:else if configuration?.ratedVoltageV != null}
					<Read label="Rated voltage" value={testValue(configuration.ratedVoltageV, 'V', 0)}/>
				{/if}
				<Read label="Capacity (Ah)" value={testValue(technical?.ratedCapacity, 'Ah')}/>
				<Read label="Cell / block count per string" value={technical?.cellQty ?? 'No data'}/>
			</div>
		</Panel>
	</div>
	<div class="two"><Panel title="Manufacturing"><div class="grid"><Field readOnly={!editing} label="Batch / lot number" bind:value={device.batchLotNumber}/><Field readOnly={!editing} label="Manufacturing date" type="date" bind:value={device.manufacturingDate}/><Field readOnly={!editing} label="Commissioning date" type="date" bind:value={device.commissioningDate}/></div></Panel><Panel title="Installation"><div class="grid"><Field readOnly={!editing} label="Installation date" type="date" bind:value={device.installationDate}/><Field readOnly={!editing} label="Responsible person" bind:value={device.responsiblePerson}/><Field readOnly={!editing} label="Sensor mapping" bind:value={device.sensorMapping}/><label>Sensor calibration status<select disabled={!editing} bind:value={device.sensorCalibrationStatus}><option value="">Select status</option><option>Calibrated</option><option>Due for calibration</option><option>Not calibrated</option></select></label></div></Panel></div>
	<div class="wide">
		<Panel title="Charging">
			<div class="grid eval">
				<Read label="Float · V/cell @ 25 °C" value={chargingRange(technical?.floatVoltage, technical?.floatVoltageToleranceV)}/>
				<Read label="Boost · V/cell @ 25 °C" value={chargingRange(technical?.boostVoltage, technical?.boostVoltageToleranceV)}/>
				{#if configuration === undefined}
					<Field readOnly={!editing} label="Current limit (A)" type="number" bind:value={device.currentLimit}/>
				{:else if configuration?.chargeCurrentLimitA != null}
					<Read label="Current limit (A)" value={testValue(configuration.chargeCurrentLimitA, 'A')}/>
				{/if}
			</div>
		</Panel>
	</div>
	<div class="wide"><Panel title="Testing &amp; Health">
		{#if reference}
			<div class="test-reference">
				<span>{reference.eventType === 'INITIAL_BASELINE' ? 'Initial Baseline' : 'Six-month inspection'} #{reference.eventId} · {new Date(reference.approvedAt).toLocaleString()}</span>
				{#if onOpenReport}<button type="button" onclick={() => { if (reference) onOpenReport(Number(selectedIndex), reference.eventId); }}>View report</button>{/if}
			</div>
		{:else}<p class="test-reference">No approved test results for this string.</p>{/if}
		<div class="grid health">
			<Read label="Voc" value={testValue(reference?.vocV, 'V')}/>
			<Read label="Float voltage" value={testValue(reference?.floatVoltageV, 'V')}/>
			<Read label="Float current" value={testValue(reference?.floatCurrentA, 'A', 3)}/>
			<Read label="Average internal resistance" value={testValue(reference?.averageResistanceUohm, 'µΩ', 0)}/>
			<Read label="Average cell temperature" value={testValue(reference?.averageCellTemperatureC, '°C', 1)}/>
			<Read label={reference?.socPct == null ? 'SoC (live estimate)' : 'SoC'} value={testValue(reference?.socPct ?? telemetry?.summary.stringSoC, '%', 1)}/>
			<Read label={reference?.sohPct == null ? 'SoH (live estimate)' : 'SoH'} value={testValue(reference?.sohPct ?? telemetry?.summary.stringSoH, '%', 1)}/>
			<Field readOnly={!editing} label="SOH warning limit (%)" type="number" bind:value={device.sohWarningThreshold}/><Field readOnly={!editing} label="SOH replacement limit (%)" type="number" bind:value={device.sohReplaceThreshold}/><Field readOnly={!editing} label="Planned replacement date" type="date" bind:value={device.replacementDate}/></div></Panel></div>
	<div class="wide"><Panel title="Completed calibration SoH history">{#if !selected}<p class="history-empty">Select a string to view calibration results.</p>{:else if history.length}<div class="history-list"><table><thead><tr><th>Measured at</th><th>SoH</th><th>Source</th></tr></thead><tbody>{#each history as point}<tr><td>{new Date(point.measuredAt).toLocaleString()}</td><td>{fmt(point.soh, 1)} %</td><td>{point.source}{#if point.sourceEventId != null}<span> · </span>{#if onOpenReport}<button type="button" onclick={() => onOpenReport?.(Number(selectedIndex), point.sourceEventId!)}>Event #{point.sourceEventId}</button>{:else}Event #{point.sourceEventId}{/if}{/if}</td></tr>{/each}</tbody></table></div>{:else}<p class="history-empty">No completed calibration SoH results for this string.</p>{/if}</Panel></div>
	{#if ready}<BmsChangeHistory scope={{ kind: 'asset', stringIndex: Number(selectedIndex) || undefined }} refresh={changeHistoryRefresh} />{/if}
</section>
<style>
	.test-reference { display:flex; align-items:center; flex-wrap:wrap; gap:10px; margin:0 0 14px; color:#536078; }
	.test-reference button { padding:5px 9px; border:1px solid #d4dff0; border-radius:6px; color:#1749ad; background:white; cursor:pointer; }

	.page{animation:in .18s ease}.head{display:flex;justify-content:space-between;gap:18px;margin-bottom:18px}.head h2{display:flex;align-items:center;gap:9px;margin:0;color:#172b4d;font-size:24px;font-weight:500}.head p{margin:7px 0 0;color:#718096;font-size:16px}.primary{display:inline-flex;align-items:center;gap:7px;height:39px;padding:0 14px;border:0;border-radius:8px;color:#fff;background:#1749ad;font:inherit;cursor:pointer}.device-records{display:flex;align-items:end;justify-content:space-between;gap:18px;margin-bottom:15px;padding:14px 17px;border:1px solid #e1e7f0;border-radius:11px;background:#fff}.device-records>div{display:grid;gap:5px}.device-records>div strong{color:#30425e;font-size:15px;font-weight:600}.device-records>div span,.device-records>span{color:#7b8799;font-size:12px}.device-records label{min-width:260px}.two{display:grid;grid-template-columns:1fr 1fr;gap:15px;margin-bottom:15px}.wide{margin-bottom:15px}.shared-grid{grid-template-columns:repeat(5,minmax(0,1fr))!important}.grid{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:13px 14px}.grid.eval,.grid.health{grid-template-columns:repeat(3,minmax(0,1fr))}label{display:grid;gap:6px;color:#536078;font-size:13px}input,select{width:100%;height:39px;padding:0 11px;border:1px solid #d7dfeb;border-radius:7px;color:#273853;background:#fff;font:inherit;font-size:14px}input:disabled{color:#718096;background:#f5f7fa}.history-empty{margin:0;color:#718096;font-size:13px}.history-list{overflow-x:auto}.history-list table{width:100%;border-collapse:collapse;color:#40516c;font-size:13px;text-align:left}.history-list th,.history-list td{padding:9px 11px;border-bottom:1px solid #e7ecf3}.primary:disabled{opacity:.55;cursor:not-allowed}.notice,.error{margin-bottom:13px;padding:10px 12px;border-radius:8px;font-size:13px}.notice{display:flex;align-items:center;gap:7px;color:#28784e;background:#f2fbf5;border:1px solid #cae7d5}.error{color:#b42318;background:#fff1f0;border:1px solid #f3cac6}@keyframes in{from{opacity:0;transform:translateY(4px)}}@media(max-width:1200px){.shared-grid{grid-template-columns:repeat(3,minmax(0,1fr))!important}}@media(max-width:950px){.two{grid-template-columns:1fr}.grid.eval,.grid.health,.shared-grid{grid-template-columns:1fr 1fr!important}}@media(max-width:650px){.head{flex-direction:column}.head .primary{justify-content:center}.grid,.grid.eval,.grid.health,.shared-grid{grid-template-columns:1fr!important}.device-records{align-items:stretch;flex-direction:column}.device-records label{min-width:0}}
</style>
