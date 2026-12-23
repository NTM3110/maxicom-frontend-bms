<script lang="ts">
	import { getBmsHealthDashboardSnapshot as getBmsDashboardSnapshot, type BmsHealthDashboardItem as BmsDashboardItem } from '$lib/services/bms-runtime-health';
	import { Activity, ArrowLeft, Home, Play, RefreshCw, X } from '@lucide/svelte';
	import { onMount } from 'svelte';
	import BmsLiveStringPanel from './BmsLiveStringPanel.svelte';
	import BmsStringStatus from './BmsStringStatus.svelte';
	import MeasurementHistoryPage from './MeasurementHistoryPage.svelte';
	import { countFleetActiveAlarms } from '$lib/services/bms-alarm-summary';
	import { createCalibrationEvent, getCalibrationEvent, hasBmsSession, listCalibrationEvents, listOpenBmsMonitoringAlarms, startCalibrationEvent, type BmsAlarmOccurrence, type CalibrationEventDetail, type CalibrationEventType } from '$lib/services/bms-api';
	import { emptyBmsSiteProfile, type BmsSiteProfile } from '$lib/services/bms-asset-profile';
	import { getBmsAssetSite } from '$lib/services/bms-api';

	let { initialExpandedStringKey = '', onOpenCalibration = (_stringIndex:number,_eventId=0) => undefined, onOpenAlerts = (_stringKey:string) => undefined, canOperate = true }: { initialExpandedStringKey?: string; onOpenCalibration?: (stringIndex:number,eventId?:number) => void; onOpenAlerts?: (stringKey:string) => void; canOperate?: boolean } = $props();
	let site=$state<BmsSiteProfile>(emptyBmsSiteProfile());
	let items=$state<BmsDashboardItem[]>([]),loading=$state(false),error=$state('');
	let alarmsByString=$state<Record<string,BmsAlarmOccurrence[]|null>>({});
	let alarmError=$state('');
	let selectionError = $state('');
	let expandedStringId=$state<string|null>(null);
	let historyStringKey=$state<string|null>(null);
	let expandedString=$derived(items.find(item=>item.config.id===expandedStringId)??null);
	let visibleItems=$derived(expandedString?[expandedString]:items);
	let activeCalibrations=$state<CalibrationEventDetail[]>([]);
	let calibrateOpen=$state(false),creatingCalibration=$state(false),calibrationCreateError=$state(''),calibrationStringIndex=$state(0);
	let calibrationType=$state<Extract<CalibrationEventType,'INITIAL_BASELINE'|'MONTHLY_INSPECTION'>>('INITIAL_BASELINE');
	let selectedCalibrationString = $derived(items.find(item => item.config.stringIndex === calibrationStringIndex));
	let mounted=false;
	let loadPromise:Promise<void>|null=null;
	let activeAlarmCount=$derived(countFleetActiveAlarms(items.map(item=>item.config.id),alarmsByString));
	let offlineStrings=$derived(items.filter(item=>statusFor(item)==='offline').length);
	let unknownAlarmStrings=$derived(items.filter(item=>statusFor(item)==='unknown').length);
	let selectedOpenCalibration = $derived(selectedCalibrationString ? calibrationFor(selectedCalibrationString) : null);

	onMount(()=>{expandedStringId=initialExpandedStringKey||null;mounted=true;void loadSite();void load();const timer=setInterval(()=>{void loadSite();void load(false)},15000);return()=>{mounted=false;clearInterval(timer)}});
	async function loadSite(){if(!mounted)return;if(!hasBmsSession()){site=emptyBmsSiteProfile();return}try{const result=await getBmsAssetSite();if(!mounted||!hasBmsSession())return;site={...emptyBmsSiteProfile(),...(result.profile??{})}}catch{site=emptyBmsSiteProfile()}}
	function load(showActivity=true):Promise<void>{
		if(!mounted||!hasBmsSession())return Promise.resolve();
		if(loadPromise)return loadPromise;
		loadPromise=runLoad(showActivity).finally(()=>{loadPromise=null});
		return loadPromise;
	}
	async function runLoad(showActivity: boolean) {
		if (!hasBmsSession()) {
			items = [];
			alarmsByString = {};
			activeCalibrations = [];
			error = 'Connecting to the BMS platform…';
			return;
		}
		if (showActivity) loading = true;
		try {
			const data = await getBmsDashboardSnapshot();
			if (!mounted || !hasBmsSession()) return;
			const [alarmResults, eventLists] = await Promise.all([
				Promise.allSettled(data.map(item => listOpenBmsMonitoringAlarms(item.config.id))),
				Promise.all(data.map(item => listCalibrationEvents(item.config.stringIndex).catch(() => [])))
			]);
			if (!mounted || !hasBmsSession()) return;
			const nextAlarms: Record<string, BmsAlarmOccurrence[] | null> = {};
			alarmResults.forEach((result, index) => {
				nextAlarms[data[index].config.id] = result.status === 'fulfilled' ? result.value : null;
			});
			alarmsByString = nextAlarms;
			alarmError = alarmResults.some(result => result.status === 'rejected')
				? 'Alarm occurrences could not be loaded for some strings. Their alarm status is unavailable.'
				: '';
			const selectedStringKey = historyStringKey ?? expandedStringId;
			if (selectedStringKey && !data.some((item) => item.config.id === selectedStringKey)) {
				expandedStringId = null;
				historyStringKey = null;
				selectionError = `Battery string ${selectedStringKey} is no longer available. Select another string.`;
			}
			items = data;

			const listedStringKeys = new Map<number, Set<string>>();
			eventLists.forEach((events, index) => {
				for (const event of events) {
					if (!isOpenCalibration(event)) continue;
					const stringKeys = listedStringKeys.get(event.calibrationEventId) ?? new Set<string>();
					stringKeys.add(data[index].config.id);
					listedStringKeys.set(event.calibrationEventId, stringKeys);
				}
			});
			const details = await Promise.all(Array.from(listedStringKeys, async ([eventId, stringKeys]) => {
				const event = await getCalibrationEvent(eventId).catch(() => null);
				if (!event || event.calibrationEventId !== eventId || !isOpenCalibration(event)) return null;
				return stringKeys.has(event.configuration?.stringKey) ? event : null;
			}));
			if (!mounted || !hasBmsSession()) return;
			activeCalibrations = details.filter((event): event is CalibrationEventDetail => event !== null);
			error = '';
		} catch (cause) {
			if (mounted) error = cause instanceof Error ? cause.message : 'Unable to load the BMS dashboard.';
		} finally {
			loading = false;
		}
	}
	function display(value:string){return value.trim()||'Not set'}
	function openCalibrate(){const selected=items.find(item=>{const event=calibrationFor(item);return !event||event.status==='DRAFT'})??items[0];calibrationStringIndex=selected?.config.stringIndex??0;const openEvent=selected?calibrationFor(selected):null;calibrationType=openEvent?.status==='DRAFT'&&openEvent.eventType==='MONTHLY_INSPECTION'?'MONTHLY_INSPECTION':'INITIAL_BASELINE';calibrationCreateError='';calibrateOpen=true}
	function selectCalibrationString(item:BmsDashboardItem){calibrationStringIndex=item.config.stringIndex;const openEvent=calibrationFor(item);if(openEvent?.status==='DRAFT'&&(openEvent.eventType==='INITIAL_BASELINE'||openEvent.eventType==='MONTHLY_INSPECTION'))calibrationType=openEvent.eventType}
	function isOpenCalibration(event: Pick<CalibrationEventDetail, 'status'>) {
		return ['DRAFT', 'ACTIVE', 'BLOCKED', 'REVALIDATION_REQUIRED'].includes(event.status);
	}
	function calibrationFor(item: BmsDashboardItem) {
		return activeCalibrations.find(event => event.configuration?.stringKey === item.config.id) ?? null;
	}
	function duplicateOpenEvent(cause: unknown) {
		const value = cause instanceof Error ? cause.message : String(cause);
		return value.includes('calibration_event_one_open_per_string') || value.toLowerCase().includes('duplicate key');
	}
	async function recoverOpenCalibration(item: BmsDashboardItem) {
		const summaries = await listCalibrationEvents(item.config.stringIndex);
		const summary = summaries.find(isOpenCalibration);
		if (!summary) return null;
		const event = await getCalibrationEvent(summary.calibrationEventId);
		return event.calibrationEventId === summary.calibrationEventId && event.configuration?.stringKey === item.config.id && isOpenCalibration(event)
			? event
			: null;
	}
	async function createAndStartCalibration() {
		const selected = selectedCalibrationString;
		if (!selected || creatingCalibration || (selectedOpenCalibration && selectedOpenCalibration.status !== 'DRAFT')) return;
		const { id: stringKey, stringIndex } = selected.config;
		if (selectedOpenCalibration?.eventType === 'SIX_MONTH_INSPECTION') {
			onOpenCalibration(stringIndex, selectedOpenCalibration.calibrationEventId);
			return;
		}
		creatingCalibration = true;
		calibrationCreateError = '';
		try {
			let openEvent = selectedOpenCalibration;
			if (!openEvent) {
				try {
					openEvent = calibrationType === 'INITIAL_BASELINE'
						? await createCalibrationEvent({ stringIndex, eventType: 'INITIAL_BASELINE', currentDirection: 'NEGATIVE', dischargeMethod: 'C10', dischargeEndpointMode: 'FULL_CUTOFF' })
						: await createCalibrationEvent({ stringIndex, eventType: 'MONTHLY_INSPECTION', currentDirection: 'NEGATIVE' });
				} catch (cause) {
					if (!duplicateOpenEvent(cause)) throw cause;
					openEvent = await recoverOpenCalibration(selected);
					if (!openEvent) throw cause;
				}
			}
			if (openEvent.configuration?.stringKey !== stringKey) throw new Error('The calibration event does not match the selected string.');
			if (openEvent.eventType === 'SIX_MONTH_INSPECTION' && openEvent.status === 'DRAFT') {
				onOpenCalibration(stringIndex, openEvent.calibrationEventId);
				return;
			}
			const current = openEvent.status === 'DRAFT'
				? await startCalibrationEvent(openEvent.calibrationEventId, openEvent.eventVersion)
				: openEvent;
			if (current.calibrationEventId !== openEvent.calibrationEventId || current.configuration?.stringKey !== stringKey) {
				throw new Error('The calibration event response does not match the selected event and string.');
			}
			activeCalibrations = [current, ...activeCalibrations.filter(event => event.configuration?.stringKey !== stringKey)];
			calibrateOpen = false;
		} catch (cause) {
			calibrationCreateError = cause instanceof Error ? cause.message : 'Unable to create and start the calibration event.';
		} finally {
			creatingCalibration = false;
		}
	}
	function activeAlarms(item:BmsDashboardItem){return alarmsByString[item.config.id]?.filter(alarm=>alarm.conditionActive)??[]}
	function disconnected(item:BmsDashboardItem){const summary=item.telemetry.summary;return!item.telemetry.active||item.telemetry.calculation.snapshotStale||[summary.avgVoltage,summary.avgResistance,summary.stringVoltage,summary.stringCurrent,summary.avgTemperature].every(value=>value===null)}
	function statusFor(item:BmsDashboardItem){return alarmsByString[item.config.id]===null||alarmsByString[item.config.id]===undefined?'unknown':activeAlarms(item).length?'alarm':disconnected(item)?'offline':'normal'}
</script>

<section class="page" data-monitoring-detail={!!expandedString || !!historyStringKey}>
	{#if historyStringKey}
		<button class="history-back" type="button" onclick={() => historyStringKey = null}><ArrowLeft size={17} /> Back to live measurements</button>
		{#key historyStringKey}<MeasurementHistoryPage initialStringKey={historyStringKey} />{/key}
	{:else}
	<div class="site-card">
		<span class="site-icon"><Home size={20}/></span>
		<div class="site-facts"><div><span>Substation</span><strong title={display(site.substation)}>{display(site.substation)}</strong></div><div><span>MAXiCom serial number</span><strong title={display(site.maxicomSerial)}>{display(site.maxicomSerial)}</strong></div></div>
		<div class="fleet-summary"><span><strong>{error&&!items.length?'—':items.length}</strong> strings</span><span class:has-alarm={(activeAlarmCount??0)>0}><strong>{(error&&!items.length)||alarmError||activeAlarmCount===null?'—':activeAlarmCount}</strong> active alarms</span><span class:has-offline={offlineStrings>0}><strong>{error&&!items.length?'—':offlineStrings}</strong> offline</span>{#if unknownAlarmStrings}<span><strong>{unknownAlarmStrings}</strong> alarm status unknown</span>{/if}</div>
		{#if canOperate}<button class="calibrate" type="button" disabled={!items.length} onclick={openCalibrate}><Activity size={17}/>Calibrate</button>{/if}
		<button class:loading class="refresh" aria-label="Refresh dashboard" disabled={loading} onclick={()=>load()}><RefreshCw size={18}/></button>
	</div>
	{#if selectionError}<div class="request-error" role="alert">{selectionError}</div>{/if}
	{#if error}<div class="request-error">{error}</div>{/if}
	{#if alarmError}<div class="request-error" role="alert">{alarmError}</div>{/if}

	{#if loading&&!items.length}
		<div class="loading-card"><i></i><strong>Loading live string data…</strong></div>
	{:else if items.length}
		<div class="string-grid" class:expanded={expandedString!==null}>{#each visibleItems as item (item.config.id)}{@const calibration=calibrationFor(item)}<BmsLiveStringPanel {item} {calibration} expanded={expandedString!==null} onToggleExpanded={() => {
				selectionError = '';
				expandedStringId = expandedStringId === item.config.id ? null : item.config.id;
			}} alarmOccurrences={alarmsByString[item.config.id]??null} onOpenCalibration={()=>onOpenCalibration(item.config.stringIndex,calibration?.calibrationEventId??0)} onOpenAlerts={()=>onOpenAlerts(item.config.id)} onOpenHistory={()=>historyStringKey=item.config.id}/>{/each}</div>
	{:else if error}
		<div class="empty-card"><strong>String data is unavailable</strong><span>Retry when the connection is available.</span></div>
	{:else}
		<div class="empty-card"><strong>No battery strings configured</strong><span>Add a string in Battery String Setup to begin monitoring.</span></div>
	{/if}

	{#if visibleItems.length}
		<section class="dashboard-status" aria-labelledby="string-status-title">
			<h2 id="string-status-title">String status</h2>
			<div class="status-grid" class:expanded={expandedString !== null}>
				{#each visibleItems as item (item.config.id)}
					<BmsStringStatus {item} />
				{/each}
			</div>
		</section>
	{/if}

	{#if calibrateOpen}<div class="modal-backdrop" role="presentation"><section class="calibrate-dialog" role="dialog" aria-modal="true" aria-labelledby="calibrate-title"><header><div><h2 id="calibrate-title">Create calibration event</h2><p>Select a battery string and event type. The event starts immediately after creation.</p></div><button type="button" aria-label="Close calibration dialog" disabled={creatingCalibration} onclick={()=>calibrateOpen=false}><X size={19}/></button></header><div class="create-calibration-body"><section><h3>String ID</h3><div class="string-options">{#each items as item}{@const openEvent=calibrationFor(item)}{@const unavailable=!!openEvent&&openEvent.status!=='DRAFT'}<label class:selected={calibrationStringIndex===item.config.stringIndex} class:unavailable><input type="radio" name="calibration-string" value={item.config.stringIndex} checked={calibrationStringIndex===item.config.stringIndex} disabled={unavailable} onchange={()=>selectCalibrationString(item)}/><span><strong>{item.config.id}</strong><small>{item.config.cellQty} cells · {item.config.cellBrand} {item.config.cellModel}{openEvent?.status==='DRAFT'?` · Draft #${openEvent.calibrationEventId}`:unavailable?` · Calibration ${openEvent?.status.toLowerCase().replaceAll('_',' ')}`:''}</small></span></label>{/each}</div></section><section><h3>Event type</h3><div class="event-options"><label class:selected={calibrationType==='INITIAL_BASELINE'} class:locked={selectedOpenCalibration?.status==='DRAFT'}><input type="radio" name="calibration-type" value="INITIAL_BASELINE" disabled={selectedOpenCalibration?.status==='DRAFT'} bind:group={calibrationType}/><span><strong>Initial Baseline</strong><small>First charge, discharge and baseline measurement workflow</small></span></label><label class:selected={calibrationType==='MONTHLY_INSPECTION'} class:locked={selectedOpenCalibration?.status==='DRAFT'}><input type="radio" name="calibration-type" value="MONTHLY_INSPECTION" disabled={selectedOpenCalibration?.status==='DRAFT'} bind:group={calibrationType}/><span><strong>Monthly Inspection</strong><small>Periodic operational inspection and recorded measurements</small></span></label></div>{#if selectedOpenCalibration?.status==='DRAFT'}<p class="draft-note">Event #{selectedOpenCalibration.calibrationEventId} already exists for this string. {selectedOpenCalibration.eventType === 'SIX_MONTH_INSPECTION' ? 'Review the frozen reference and target before starting.' : 'It will be started instead of creating a duplicate.'}</p>{/if}</section>{#if calibrationCreateError}<div class="create-error">{calibrationCreateError}</div>{/if}</div><footer><button class="secondary" type="button" disabled={creatingCalibration} onclick={()=>calibrateOpen=false}>Cancel</button><button class="primary" type="button" disabled={!calibrationStringIndex||creatingCalibration||(selectedOpenCalibration?.status!=='DRAFT'&&!!selectedOpenCalibration)} onclick={createAndStartCalibration}><Play size={16}/>{creatingCalibration?'Starting…':selectedOpenCalibration?.eventType==='SIX_MONTH_INSPECTION'?'Review draft':selectedOpenCalibration?.status==='DRAFT'?'Start existing event':'Create & start'}</button></footer></section></div>{/if}
	{/if}
</section>

<style>
	.history-back { display:inline-flex; align-items:center; gap:8px; margin-bottom:16px; padding:8px 12px; font:inherit; font-size:14px; cursor:pointer; }
	.page{animation:enter .18s ease-out}.site-card{display:flex;flex-wrap:wrap;align-items:center;gap:14px;min-height:76px;padding:13px 15px;border:1px solid #e1e7f0;border-radius:11px;background:#fff}.site-icon{display:grid;flex:0 0 38px;width:38px;height:38px;place-items:center;border-radius:9px;color:#2653ba;background:#eaf0ff}.site-facts{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));min-width:min(240px,100%);max-width:760px;flex:1}.site-facts>div{min-width:0;padding:0 15px;border-right:1px solid #e7ecf3}.site-facts>div:first-child{padding-left:0}.site-facts>div:last-child{border-right:0}.site-facts span,.site-facts strong{display:block;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}.site-facts span{color:#78859a;font-size:11px}.site-facts strong{margin-top:5px;color:#2f425e;font-size:14px;font-weight:600}.fleet-summary{display:flex;flex-wrap:wrap;min-width:0;gap:7px;margin-left:auto}.fleet-summary span{display:inline-flex;align-items:baseline;gap:4px;padding:6px 9px;border-radius:13px;color:#647187;background:#f3f5f8;font-size:11px}.fleet-summary strong{color:#35465f;font-size:13px;font-weight:500}.fleet-summary .has-alarm{color:#a74138;background:#fff0ef}.fleet-summary .has-alarm strong{color:#b7352c}.fleet-summary .has-offline{color:#6e7785;background:#edf0f4}.calibrate{flex-shrink:0;display:inline-flex;align-items:center;gap:7px;height:38px;padding:0 12px;border:0;border-radius:8px;color:#fff;background:#1749ad;font:inherit;font-size:13px;font-weight:600;cursor:pointer}.calibrate:disabled{opacity:.5;cursor:not-allowed}.refresh{flex-shrink:0;display:grid;width:36px;height:36px;place-items:center;border:1px solid #d9e1ec;border-radius:8px;color:#496389;background:#fff;cursor:pointer}.refresh.loading :global(svg){animation:spin .8s linear infinite}.request-error{margin-top:10px;padding:9px 11px;border:1px solid #efddae;border-radius:8px;color:#765b28;background:#fff9e9;font-size:12px}
	.string-grid{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:14px;align-items:start;margin-top:14px}.loading-card,.empty-card{display:grid;min-height:330px;margin-top:14px;place-content:center;justify-items:center;border:1px solid #e1e7f0;border-radius:12px;color:#79869a;background:#fff;text-align:center}.loading-card i{width:25px;height:25px;margin-bottom:10px;border:2px solid #dce5f2;border-top-color:#2c5ab4;border-radius:50%;animation:spin .8s linear infinite}.loading-card strong,.empty-card strong{color:#40516c;font-size:14px;font-weight:500}.empty-card span{margin-top:6px;font-size:12px}@keyframes spin{to{transform:rotate(360deg)}}@keyframes enter{from{opacity:0;transform:translateY(4px)}}
	.site-card{min-height:84px;padding:15px 17px}.site-icon{width:42px;height:42px}.fleet-summary{gap:8px}.fleet-summary span{padding:7px 11px;font-size:13px}.fleet-summary strong{font-size:inherit;font-weight:600;font-variant-numeric:tabular-nums}.refresh{width:40px;height:40px}.request-error{font-size:14px}.loading-card strong,.empty-card strong{font-size:16px}.empty-card span{font-size:14px}.modal-backdrop{position:fixed;inset:0;z-index:400;display:grid;place-items:center;padding:18px;background:rgba(20,35,60,.32)}.calibrate-dialog{width:min(560px,100%);max-height:calc(100vh - 36px);overflow:auto;border:1px solid #dfe6ef;border-radius:13px;background:#fff;box-shadow:0 24px 70px rgba(22,40,72,.24)}.calibrate-dialog>header{display:flex;align-items:flex-start;justify-content:space-between;gap:18px;padding:18px 20px;border-bottom:1px solid #e8edf4}.calibrate-dialog h2{margin:0;color:#263a57;font-size:19px}.calibrate-dialog header p{margin:5px 0 0;color:#718096;font-size:13px}.calibrate-dialog header button{display:grid;width:30px;height:30px;place-items:center;border:0;border-radius:7px;color:#617087;background:#f3f6fa;cursor:pointer}.create-calibration-body{display:grid;gap:18px;padding:17px 20px}.create-calibration-body h3{margin:0 0 9px;color:#40516c;font-size:13px;font-weight:600}.string-options,.event-options{display:grid;gap:8px}.string-options label,.event-options label{display:flex;align-items:center;gap:11px;padding:11px 12px;border:1px solid #e0e7f0;border-radius:9px;cursor:pointer}.string-options label.selected,.event-options label.selected{border-color:#91afe1;background:#f4f8ff}.string-options label.unavailable,.event-options label.locked{cursor:not-allowed;opacity:.58;background:#f5f6f8}.string-options input,.event-options input{width:16px;height:16px;flex:none;accent-color:#1749ad}.string-options label span,.event-options label span{display:grid;gap:4px}.string-options strong,.event-options strong{color:#30445f;font-size:14px}.string-options small,.event-options small{color:#748299;font-size:12px}.draft-note{margin:9px 0 0;padding:8px 10px;border-radius:7px;color:#755a26;background:#fff7e8;font-size:12px;line-height:1.4}.create-error{padding:9px 11px;border-radius:7px;color:#a53b31;background:#fff1ef;font-size:12px}.calibrate-dialog footer{display:flex;justify-content:flex-end;gap:8px;padding:12px 20px;border-top:1px solid #e8edf4}.calibrate-dialog footer button{display:inline-flex;align-items:center;justify-content:center;gap:7px;min-height:38px;padding:0 13px;border-radius:8px;font:inherit;font-size:13px;font-weight:600;cursor:pointer}.calibrate-dialog footer .secondary{border:1px solid #d8e0eb;color:#40516f;background:#fff}.calibrate-dialog footer .primary{border:0;color:#fff;background:#1749ad}.calibrate-dialog footer button:disabled,.calibrate-dialog header button:disabled{opacity:.5;cursor:not-allowed}
	.string-grid.expanded{grid-template-columns:minmax(0,1fr)}
	.dashboard-status { margin-top: 16px; }
	.dashboard-status h2 { margin: 0 0 8px; color: #30455f; font-size: 16px; font-weight: 500; }
	.status-grid { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 8px 14px; align-items: start; }
	.status-grid.expanded { grid-template-columns: minmax(0, 1fr); }
	@media (max-width: 620px) { .status-grid { grid-template-columns: minmax(0, 1fr); } }
	@media(max-width:1180px){.site-facts{max-width:none}}@media(max-width:900px){.site-card{align-items:flex-start;flex-wrap:wrap}.site-facts{order:2;flex-basis:calc(100% - 60px)}.fleet-summary{order:3;width:100%;margin-left:0}.calibrate{margin-left:auto}}@media(max-width:620px){.site-facts{min-width:0;grid-template-columns:1fr;gap:9px}.site-facts>div{padding:0;border:0}}@media(max-width:520px){.fleet-summary{flex-wrap:wrap}.calibrate{order:4;width:100%;justify-content:center}}
</style>
