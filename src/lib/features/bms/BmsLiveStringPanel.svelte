<script lang="ts">
	import type { BmsRuntimeHealth } from '$lib/services/bms-runtime-health';
	import { BatteryCharging, Download, History, Maximize2, Minimize2 } from '@lucide/svelte';
	import { countActiveAlarms } from '$lib/services/bms-alarm-summary';
	import BmsActiveCalibrationStatus from './BmsActiveCalibrationStatus.svelte';
	import BmsLiveCellChart from './BmsLiveCellChart.svelte';
	import { downloadCurrentBmsMeasurement, type BmsAlarmOccurrence, type BmsCellTelemetry, type BmsDashboardItem, type CalibrationEventDetail } from '$lib/services/bms-api';

	type CellMode='voltage'|'temperature'|'soc';
	type AlarmMetric = { label: string; unit?: string; measurement?: 'voltage' | 'temperature' | 'resistance' };
	const alarmMetrics: Readonly<Record<string, AlarmMetric>> = {
		LOW_CELL_VOLTAGE: { label: 'Low cell voltage', unit: 'V', measurement: 'voltage' },
		HIGH_CELL_VOLTAGE: { label: 'High cell voltage', unit: 'V', measurement: 'voltage' },
		CELL_TEMPERATURE: { label: 'Cell temperature', unit: '°C', measurement: 'temperature' },
		CELL_RESISTANCE: { label: 'Cell resistance', unit: 'µΩ', measurement: 'resistance' },
		SENSOR_MODULE_FAILURE: { label: 'Sensor / module failure' }
	};
	let { item, calibration = null, alarmOccurrences = null, onOpenCalibration = () => undefined, onOpenAlerts = () => undefined, onOpenHistory, expanded = false, onToggleExpanded = () => undefined }: { item:BmsDashboardItem & { runtimeHealth?: BmsRuntimeHealth | null }; calibration?:CalibrationEventDetail|null; alarmOccurrences?:BmsAlarmOccurrence[]|null; onOpenCalibration?:()=>void; onOpenAlerts?:()=>void; onOpenHistory?:()=>void; expanded?:boolean; onToggleExpanded?:()=>void }=$props();
	let tab=$state<CellMode>('voltage');
	let exportFormat = $state<'XLSX' | 'PDF'>('XLSX');
	let exporting = $state(false);
	let exportError = $state('');
	async function exportCurrent() {
		if (exporting) return;
		exportError = '';
		exporting = true;
		try {
			await downloadCurrentBmsMeasurement(item.config.stringIndex, exportFormat);
		} catch (cause) {
			exportError = cause instanceof Error ? cause.message : 'Unable to export the current measurements.';
		} finally {
			exporting = false;
		}
	}
	let stringLabel = $derived(`ID${item.config.stringIndex}`);
	let summary = $derived(item.telemetry.summary);
	let cells=$derived.by(()=>{
		const returned=new Map(item.telemetry.cells.map(cell=>[cell.id,cell]));
		return Array.from({length:item.config.cellQty},(_,index)=>returned.get(index+1)??{
			id:index+1,voltage:null,temperature:null,resistance:null,ir:null,soc:null,soh:null,availabilityWarning:'No telemetry returned',measuredAtEpochMs:null,ageMs:null,quality:'UNAVAILABLE',socEstimator:null,sohEstimator:null
		} satisfies BmsCellTelemetry);
	});
	let cellGroups=$derived.by(()=>{const split=Math.ceil(cells.length/2);return[cells.slice(0,split),cells.slice(split)]});
	let apiCells=$derived(item.telemetry.cells.filter(cell=>hasMeasurement(cell)));
	let alarmsByCell = $derived.by(() => {
		const byCell = new Map<number, BmsAlarmOccurrence[]>();
		for (const alarm of alarmOccurrences ?? []) {
			if (!alarm.conditionActive || alarm.cellIndex == null) continue;
			const alarms = byCell.get(alarm.cellIndex);
			if (alarms) alarms.push(alarm);
			else byCell.set(alarm.cellIndex, [alarm]);
		}
		return byCell;
	});
	let alarmStateUncertain=$derived(!item.telemetry.monitoring||item.telemetry.monitoring.stale);
	let alarmCount=$derived(countActiveAlarms(alarmOccurrences)??0);
	let stringDisconnected=$derived(!item.telemetry.active||item.telemetry.calculation.snapshotStale||[item.telemetry.summary.avgVoltage,item.telemetry.summary.avgResistance,item.telemetry.summary.stringVoltage,item.telemetry.summary.stringCurrent,item.telemetry.summary.avgTemperature].every(input=>input===null));
	let stringTone=$derived(alarmOccurrences===null?'unknown':alarmCount>0?'alarm':stringDisconnected?'offline':'normal');
	let snapshot=$derived(item.telemetry.calculation.snapshotTimestamp?new Date(item.telemetry.calculation.snapshotTimestamp).toLocaleTimeString([], {hour:'2-digit',minute:'2-digit',second:'2-digit'}):'N/A');
	let readinessTone=$derived(item.runtimeHealth?.componentsReady?'normal':item.runtimeHealth?'pending':'offline');
	let readinessLabel=$derived(item.runtimeHealth?.componentsReady?'Ready':item.runtimeHealth?'Starting':'Unavailable');
	let diagnosticMessage=$derived.by(()=>{
		const telemetry=item.telemetry;
		if(telemetry.calculation.snapshotStale)return telemetry.calculation.snapshotAgeMs===null?'Live snapshot is stale.':`Live snapshot is ${Math.floor(telemetry.calculation.snapshotAgeMs/1000)} seconds old.`;
		if(telemetry.calculation.error)return `SoC / SoH calculation: ${telemetry.calculation.error}`;
		if(telemetry.statusMessage)return telemetry.statusMessage;
		if(telemetry.calculation.stringWarning)return telemetry.calculation.stringWarning;
		if(telemetry.calculation.unavailableTaCellIds.length)return `TA unavailable: cells ${telemetry.calculation.unavailableTaCellIds.join(', ')}`;
		if(!telemetry.calculation.calculatorAvailable)return 'SoC / SoH calculator is not active.';
		return '';
	});
	let estimatorMessage=$derived.by(()=>{
		const provenance=item.telemetry.summary.sohEstimator;
		if(!provenance)return'';
		if(provenance.quality==='AUTHORITATIVE')return provenance.note??'SoH uses the published Initial Baseline reference.';
		if(provenance.state==='ACTIVE_INITIAL_BASELINE'||provenance.quality==='PROVISIONAL')return provenance.note??'Initial Baseline is in progress; this SoH is provisional and not authoritative.';
		if(provenance.method==='RESISTANCE_ESTIMATE'||provenance.state==='NO_REFERENCE')return provenance.note??'SoH is estimated from resistance. Complete and publish an Initial Baseline for authoritative capacity-based SoH.';
		return provenance.note??(provenance.quality==='UNAVAILABLE'?'SoH estimator data is unavailable.':'');
	});

	function value(input:number|null|undefined,digits=1){return input===null||input===undefined?'—':input.toFixed(digits)}
	function hasMeasurement(cell:BmsCellTelemetry){return[cell.voltage,cell.temperature,cell.resistance,cell.ir,cell.soc,cell.soh].some(input=>input!==null)}
	function alarmLabel(code: string) {
		return alarmMetrics[code]?.label ?? code.toLowerCase().replaceAll('_', ' ');
	}
	function triggerReading(reading: number, unit?: string) {
		const formatted = reading.toLocaleString(undefined, { maximumFractionDigits: 3 });
		return unit ? `${formatted} ${unit}` : formatted;
	}
	function cellTone(cell: BmsCellTelemetry, alarms: BmsAlarmOccurrence[]) {
		if (alarmOccurrences === null) return 'unknown';
		if (alarms.length) return 'alarm';
		if (cell.quality === 'RETAINED') return 'retained';
		return cell.quality === 'STALE' || cell.quality === 'UNAVAILABLE' || !hasMeasurement(cell) ? 'offline' : 'normal';
	}
	function cellTitle(cell: BmsCellTelemetry, alarms: BmsAlarmOccurrence[]) {
		const age = cell.ageMs === null ? '' : ` · ${Math.floor(cell.ageMs / 1000)}s old`;
		if (alarmOccurrences === null) return 'Alarm status unavailable';
		if (alarms.length) {
			const state = alarmStateUncertain ? 'Last known active' : 'Active';
			return `${state}: ${alarms.map(alarm => alarmLabel(alarm.alarm)).join(', ')} · ${cell.quality}${age}`;
		}
		if (cell.availabilityWarning) return `${cell.quality}${age} · ${cell.availabilityWarning}`;
		return cell.quality === 'FRESH' ? 'Fresh' : `${cell.quality}${age}`;
	}
	function qualityLabel(cell:BmsCellTelemetry){return cell.quality==='FRESH'?'':cell.quality==='RETAINED'?'Retained':cell.quality==='STALE'?'Stale':'N/A'}
	function rangeLabel(group:BmsCellTelemetry[]){return group.length?`Cells ${group[0].id}–${group[group.length-1].id}`:'No cells'}
	function cellPower(cell:BmsCellTelemetry){const current=item.telemetry.summary.stringCurrent;return cell.voltage===null||current===null?null:cell.voltage*current}
	function firstValue(cell:BmsCellTelemetry){return tab==='voltage'?value(cell.voltage,3):tab==='temperature'?value(cell.temperature,1):value(cell.soc,1)}
	function secondValue(cell:BmsCellTelemetry){return tab==='voltage'?value(cell.resistance,1):tab==='temperature'?value(cellPower(cell),2):value(cell.soh,1)}
	function measured(input:number|null|undefined,digits:number,unit:string){return input===null||input===undefined?'—':`${input.toFixed(digits)} ${unit}`}
	function configured(input:number,digits:number,unit:string){return !Number.isFinite(input)||input<=0?'N/A':`${input.toFixed(digits)} ${unit}`}
	function extreme(index:number|null,valueInput:number|null,digits:number,unit:string){return index===null||valueInput===null?'—':`Cell ${index} · ${valueInput.toFixed(digits)} ${unit}`}
	function channelAvailable(input:number|null){return item.telemetry.active&&!item.telemetry.calculation.snapshotStale&&input!==null}
</script>

<article class="string-panel" data-idle-return-blocked={exporting}>
	<header class="string-head" class:expanded class:has-calibration={calibration !== null}>
		<div class="string-title"><span class="string-icon"><BatteryCharging size={18}/></span><div><div class="title-line"><h2>{stringLabel}</h2>{#if item.config.ratedVoltageV != null}<span>{item.config.ratedVoltageV} V DC</span>{/if}</div><p>{item.config.cellBrand || 'Unknown brand'} · {item.config.cellModel || 'Unknown model'}</p></div></div>
		<div class="head-actions">{#if expanded}
			<div class="export-controls">
				<label class="export-format">
					<span class="sr-only">Current measurement export format</span>
					<select bind:value={exportFormat} disabled={exporting}>
						<option value="XLSX">Excel</option>
						<option value="PDF">PDF</option>
					</select>
				</label>
				<button class="export-button" type="button" aria-label="Export current data" onclick={exportCurrent} disabled={exporting}><Download size={16} />
					{exporting ? 'Exporting…' : 'Export'}
				</button>
			</div>
		{/if}{#if expanded && onOpenHistory}
			<button type="button" onclick={onOpenHistory}><History size={16} /> History</button>
		{/if}<button class="detail-toggle" type="button" title={expanded?"Minimize string details":"Expand string details"} aria-label={`${expanded?'Minimize':'Expand'} ${stringLabel} details`} aria-expanded={expanded} aria-controls={`string-details-${item.config.id}`} onclick={onToggleExpanded}>{#if expanded}<Minimize2 size={18}/>{:else}<Maximize2 size={18}/>{/if}</button></div>
		{#if calibration}
			<div class="header-calibration"><BmsActiveCalibrationStatus event={calibration} {expanded} onOpen={onOpenCalibration} /></div>
		{/if}
	</header>

	{#if exportError}<p class="export-error" role="alert">{exportError}</p>{/if}
	<section class="status-panel">
		<header><h3>String status</h3>{#if stringTone==='alarm'}<button type="button" class="overall-status alarm" aria-label={`View ${alarmCount} ${alarmStateUncertain?'last known active':'active'} alarm${alarmCount===1?'':'s'} for ${stringLabel}`} onclick={(event)=>{event.stopPropagation();onOpenAlerts()}}><i></i>{alarmCount} {alarmStateUncertain?'last known active':'active'} alarm{alarmCount===1?'':'s'}</button>{:else}<span class={`overall-status ${stringTone}`}><i></i>{stringTone==='unknown'?'Alarm status unavailable':stringTone==='offline'?'No telemetry':'Live API'}</span>{/if}</header>
		<div class="status-channels">
			<div class:live={channelAvailable(item.telemetry.summary.avgVoltage)}><span>Cell voltage</span><strong><i></i>{channelAvailable(item.telemetry.summary.avgVoltage)?'On':'Off'}</strong></div>
			<div class:live={channelAvailable(item.telemetry.summary.avgResistance)}><span>Resistance</span><strong><i></i>{channelAvailable(item.telemetry.summary.avgResistance)?'On':'Off'}</strong></div>
			<div class:live={channelAvailable(item.telemetry.summary.stringVoltage)}><span>String voltage</span><strong><i></i>{channelAvailable(item.telemetry.summary.stringVoltage)?'On':'Off'}</strong></div>
			<div class:live={channelAvailable(item.telemetry.summary.stringCurrent)}><span>Current</span><strong><i></i>{channelAvailable(item.telemetry.summary.stringCurrent)?'On':'Off'}</strong></div>
			<div class:live={channelAvailable(item.telemetry.summary.avgTemperature)}><span>Temperature</span><strong><i></i>{channelAvailable(item.telemetry.summary.avgTemperature)?'On':'Off'}</strong></div>
			<div class:live={channelAvailable(item.telemetry.summary.stringSoC)||channelAvailable(item.telemetry.summary.stringSoH)}><span>SOC / SOH</span><strong><i></i>{channelAvailable(item.telemetry.summary.stringSoC)||channelAvailable(item.telemetry.summary.stringSoH)?'On':'Off'}</strong></div>
		</div>
		<div class="status-meta">
			<span class={`meta-state ${readinessTone}`} title="Readiness of the configured TA/TC OpenEMS components, independent of sensor data"><i></i>Readiness: {readinessLabel}</span>
			<span title="Fresh sensor data from the latest complete acquisition snapshot">TA {item.runtimeHealth ? item.runtimeHealth.snapshotSequence === null ? 'Pending' : `${item.runtimeHealth.availableTaCount}/${item.runtimeHealth.expectedCellCount}` : 'Unavailable'} · TC {item.runtimeHealth?.tcDataState === 'AVAILABLE' ? 'Available' : item.runtimeHealth?.tcDataState === 'PENDING' ? 'Pending' : 'Unavailable'}</span>
			<span>Snapshot {item.telemetry.calculation.snapshotSequence??'N/A'} · Updated {snapshot}</span>
		</div>
		{#if diagnosticMessage}<div class="status-note warning" title={diagnosticMessage}>{diagnosticMessage}</div>{/if}
		{#if estimatorMessage}<div class:warning={item.telemetry.summary.sohEstimator?.quality!=='AUTHORITATIVE'} class="status-note" title={estimatorMessage}>{estimatorMessage}</div>{/if}
	</section>

	<section class="string-data">
		<header><h3>String Data</h3><span>Rated capacity {configured(item.config.ratedCapacity,0,'Ah')}</span></header>
		<div class="metric-grid overview-metrics">
			<div class="metric-card"><span>String voltage</span><strong>{measured(summary.stringVoltage, 2, 'V')}</strong></div>
			<div class="metric-card"><span>Current</span><strong>{measured(summary.stringCurrent, 2, 'A')}</strong></div>
			<div class="metric-card"><span>Avg. temperature</span><strong>{measured(summary.avgTemperature, 1, '°C')}</strong></div>
			<div class="metric-card"><span>String SoC</span><strong>{measured(summary.stringSoC, 1, '%')}</strong></div>
		</div>
	</section>

	<div id={`string-details-${item.config.id}`}>
	{#if expanded}
		<section class="string-data">
			<header><h3>Additional string measurements</h3></header>
			<div class="metric-grid">
				<div class="metric-card"><span>Midpoint left</span><strong>{measured(summary.midpointLeftVoltage, 2, 'V')}</strong></div>
				<div class="metric-card"><span>Midpoint right</span><strong>{measured(summary.midpointRightVoltage, 2, 'V')}</strong></div>
				<div class="metric-card"><span>Ambient temperature</span><strong>{measured(summary.ambientTemperature, 1, '°C')}</strong></div>
				<div class="metric-card"><span>String SoH</span><strong>{measured(summary.stringSoH, 1, '%')}</strong></div>
				<div class="metric-card"><span>Avg. voltage</span><strong>{measured(summary.avgVoltage, 3, 'V')}</strong></div>
				<div class="metric-card"><span>Avg. resistance</span><strong>{measured(summary.avgResistance, 1, 'µΩ')}</strong></div>
				<div class="metric-card"><span>Max. voltage</span><strong>{extreme(summary.maxVoltageCellIndex, summary.maxVoltage, 3, 'V')}</strong></div>
				<div class="metric-card"><span>Min. voltage</span><strong>{extreme(summary.minVoltageCellIndex, summary.minVoltage, 3, 'V')}</strong></div>
				<div class="metric-card"><span>Max. temperature</span><strong>{extreme(summary.maxTemperatureCellIndex, summary.maxTemperature, 1, '°C')}</strong></div>
				<div class="metric-card"><span>Min. temperature</span><strong>{extreme(summary.minTemperatureCellIndex, summary.minTemperature, 1, '°C')}</strong></div>
				<div class="metric-card"><span>Max. resistance</span><strong>{extreme(summary.maxResistanceCellIndex, summary.maxResistance, 1, 'µΩ')}</strong></div>
				<div class="metric-card"><span>Min. resistance</span><strong>{extreme(summary.minResistanceCellIndex, summary.minResistance, 1, 'µΩ')}</strong></div>
			</div>
		</section>
	<div class="cell-section">
		<header class="cell-section-title"><h3>Cell Data</h3><span>{cells.length} cells</span></header>
		<div class="cell-toolbar"><nav class="tabs" aria-label="Cell measurement"><button class:active={tab==='voltage'} onclick={()=>tab='voltage'}>Voltage / Resistance</button><button class:active={tab==='temperature'} onclick={()=>tab='temperature'}>Temperature / Power</button><button class:active={tab==='soc'} onclick={()=>tab='soc'}>SOC / SOH</button></nav><div class="legend"><span><i class="normal"></i>Fresh</span><span><i class="retained"></i>Retained</span><span><i class="alarm"></i>Alarm</span><span><i class="offline"></i>Stale / unavailable</span></div></div>
		{#if cells.length}
			<div class="cell-scroll" role="region" aria-label={`${stringLabel} cell measurements`} tabindex="0">
				<div class="cell-columns">
					{#each cellGroups as group}
						<section class="cell-group">
							<table>
								<thead><tr><th class="group-title" colspan="3" scope="colgroup">{rangeLabel(group)}</th></tr><tr><th scope="col">Cell</th>{#if tab==='voltage'}<th scope="col">Voltage (V)</th><th scope="col">Resistance (µΩ)</th>{:else if tab==='temperature'}<th scope="col">Temperature (°C)</th><th scope="col">Power (W)</th>{:else}<th scope="col">SOC (%)</th><th scope="col">SOH (%)</th>{/if}</tr></thead>
								<tbody>
									{#each group as cell (cell.id)}
										{@const cellAlarms = alarmsByCell.get(cell.id) ?? []}
										<tr class={cellTone(cell, cellAlarms)} title={cellTitle(cell, cellAlarms)}>
											<td><span class="cell-id"><i></i>{cell.id}{#if qualityLabel(cell)}<small>{qualityLabel(cell)}</small>{/if}</span></td>
											<td class:alarm-measurement={cellAlarms.some(alarm => alarmMetrics[alarm.alarm]?.measurement === tab)}>{firstValue(cell)}</td>
											<td class:alarm-measurement={tab === 'voltage' && cellAlarms.some(alarm => alarmMetrics[alarm.alarm]?.measurement === 'resistance')}>{secondValue(cell)}</td>
										</tr>
										{#if cellAlarms.length}
											<tr class="cell-alarm-details">
												<td colspan="3">
													<div class="cell-alarm-heading">Cell {cell.id} · {alarmStateUncertain ? 'Last known active alarms' : 'Active alarms'}</div>
													<ul>
														{#each cellAlarms as alarm (alarm.id)}
															{@const unit = alarmMetrics[alarm.alarm]?.unit}
															<li>
																<strong>{alarmLabel(alarm.alarm)}</strong>
																{#if alarm.triggerObservedValue != null}<span>At trigger: {triggerReading(alarm.triggerObservedValue, unit)}</span>{/if}
																{#if alarm.triggerThresholdValue != null}<span>Trigger threshold: {triggerReading(alarm.triggerThresholdValue, unit)}</span>{/if}
															</li>
														{/each}
													</ul>
												</td>
											</tr>
										{/if}
									{/each}
								</tbody>
							</table>
						</section>
					{/each}
				</div>
			</div>
		{:else}
			<div class="cell-empty"><strong>No live cell data</strong><span>The table will populate when the BMS publishes a snapshot.</span></div>
		{/if}
		<div class="chart-block"><header><h3>Cell measurement profile</h3><span>{tab==='voltage'?'Voltage and resistance':tab==='temperature'?'Temperature and power (P = V × I)':'SOC and SOH'}</span></header>{#if apiCells.length}<BmsLiveCellChart mode={tab} cells={apiCells} stringCurrent={item.telemetry.summary.stringCurrent} cutoffVoltage={item.config.cutoffVoltage}/>{:else}<div class="chart-empty">No API telemetry available for this chart.</div>{/if}</div>
	</div>
	{/if}
	</div>
</article>

<style>
	.head-actions {
		display: flex;
		flex-wrap: wrap;
		align-items: center;
		justify-content: flex-end;
		gap: 10px;
	}
	.head-actions button {
		display: inline-flex;
		flex: none;
		align-items: center;
		justify-content: center;
		gap: 7px;
		width: auto;
		min-height: 40px;
		padding: 0 13px;
		border: 1px solid #d9e2ef;
		border-radius: 8px;
		color: #36588f;
		background: #fff;
		font: inherit;
		font-size: 14px;
		font-weight: 500;
		white-space: nowrap;
		cursor: pointer;
	}
	.head-actions button:hover { border-color: #b8c9e4; background: #f1f5fc; }
	.head-actions button:focus-visible,
	.export-format select:focus-visible { outline: 2px solid #2653ba; outline-offset: 3px; }
	.head-actions button:disabled { opacity: .6; cursor: wait; }
	.export-controls { display: inline-flex; flex: none; align-items: center; }
	.export-format { display: flex; }
	.export-format select {
		box-sizing: border-box;
		min-width: 84px;
		height: 40px;
		padding: 0 10px;
		border: 1px solid #c5d4eb;
		border-right: 0;
		border-radius: 8px 0 0 8px;
		background: #f5f8fd;
		color: #36588f;
		font: inherit;
		font-size: 14px;
		cursor: pointer;
	}
	.head-actions .export-button { border-color: #2452b5; border-radius: 0 8px 8px 0; color: #fff; background: #2452b5; }
	.head-actions .export-button:hover { border-color: #1c4192; background: #1c4192; }
	.head-actions .detail-toggle { width: 40px; height: 40px; padding: 0; }
	@container (max-width: 620px) {
		.string-head.expanded { grid-template-columns: minmax(0, 1fr); }
		.expanded .head-actions { grid-column: 1 / -1; justify-content: flex-start; }
		.expanded .detail-toggle { margin-left: auto; }
	}
	.export-error { margin:0; padding:10px 14px; color:#a5342c; background:#fff3f2; }
	.sr-only { position:absolute; width:1px; height:1px; padding:0; margin:-1px; overflow:hidden; clip-path:inset(50%); white-space:nowrap; }

	.string-panel{container-type:inline-size;min-width:0;overflow:hidden;border:1px solid #dfe6f0;border-radius:13px;background:#fff;box-shadow:0 7px 22px rgba(35,54,89,.045)}
	.string-head {
		display: grid;
		grid-template-columns: minmax(0, 1fr) auto;
		align-items: center;
		gap: 10px 14px;
		min-height: 76px;
		padding: 15px 16px;
		border-bottom: 1px solid #e8edf4;
	}
	.header-calibration { grid-column: 1 / -1; min-width: 0; }
	.string-title{display:flex;align-items:center;gap:10px;min-width:0;flex:1}.string-title>div{min-width:0}.string-icon{display:grid;flex:0 0 38px;width:38px;height:38px;place-items:center;border-radius:9px;color:#2653ba;background:#eaf0ff}.title-line{display:flex;flex-wrap:wrap;align-items:center;gap:8px}.title-line h2{margin:0;overflow:hidden;color:#253956;font-size:17px;font-weight:500;text-overflow:ellipsis;white-space:nowrap}.title-line>span{padding:3px 8px;border-radius:10px;color:#40619a;background:#eef3fb;font-size:11px;white-space:nowrap}.string-title p{margin:4px 0 0;overflow:hidden;color:#6f7d91;font-size:12px;text-overflow:ellipsis;white-space:nowrap}.overall-status{display:inline-flex;align-items:center;gap:6px;padding:6px 10px;border-radius:13px;font-size:11px;white-space:nowrap}.overall-status i,.meta-state i,.status-channels strong i,.legend i,.cell-group td:first-child i{width:7px;height:7px;border-radius:50%}.overall-status.normal{color:#267449;background:#e9f7ee}.overall-status.normal i,.meta-state.normal i,.status-channels .live strong i,.legend i.normal,.cell-group tr.normal td:first-child i{background:#39a867}.overall-status.alarm{color:#a93a31;background:#fff0ef}.overall-status.alarm i,.legend i.alarm,.cell-group tr.alarm td:first-child i{background:#d8473e}.overall-status.offline{color:#687588;background:#eef1f5}.overall-status.offline i,.meta-state.offline i,.legend i.offline,.cell-group tr.offline td:first-child i{background:#98a3b2}.legend i.retained,.cell-group tr.retained td:first-child i{background:#d99b2b}.meta-state.pending i{background:#dfa83e}
	.status-panel{border-bottom:1px solid #e4eaf2;background:#fbfcfe}.status-panel>header,.string-data>header{display:flex;align-items:center;justify-content:space-between;gap:10px;min-height:43px;padding:9px 13px}.status-panel>header{border-bottom:1px solid #e9eef5;background:#f6f9fd}.status-panel h3{margin:0;color:#354862;font-size:13px;font-weight:500}.string-data h3{margin:0;color:#2f435f;font-size:16px;font-weight:600}.status-channels{display:grid;grid-template-columns:repeat(6,minmax(0,1fr));padding:12px;background:#fff}.status-channels>div{min-width:0;padding:0 8px;border-right:1px solid #e8edf4}.status-channels>div:first-child{padding-left:0}.status-channels>div:last-child{padding-right:0;border-right:0}.status-channels span,.status-channels strong{display:block}.status-channels span{overflow:hidden;color:#758399;font-size:11px;line-height:1.25;text-overflow:ellipsis;white-space:nowrap}.status-channels strong{display:flex;align-items:center;gap:5px;margin-top:5px;color:#6d7889;font-size:12px;font-weight:500}.status-channels strong i{background:#a4aeba}.status-channels .live strong{color:#28744d}.status-meta{display:grid;grid-template-columns:1fr 1.15fr 1.35fr;align-items:center;min-height:38px;padding:0 12px;border-top:1px solid #edf1f5;color:#617086;background:#f8fafd;font-size:11px}.status-meta>span{overflow:hidden;padding-right:8px;text-overflow:ellipsis;white-space:nowrap}.meta-state{display:inline-flex!important;align-items:center;gap:5px;color:#4b5e77;font-weight:500}.status-note{display:flex;align-items:center;min-height:34px;padding:7px 12px;border-top:1px solid #e7efe9;overflow:hidden;color:#406b55;background:#f4faf6;font-size:11px;line-height:1.35;text-overflow:ellipsis;white-space:nowrap}.status-note.warning{border-color:#efdfb8;color:#806127;background:#fff9eb}
	.string-data{border-bottom:0}.string-data>header{min-height:43px;padding:8px 13px;border-top:1px solid #e8edf4;border-bottom:1px solid #e8edf4;background:#f6f9fd}.string-data header span{color:#68778d;font-size:12px}
	.metric-grid {
		display: grid;
		grid-template-columns: repeat(4, minmax(0, 1fr));
		grid-auto-rows: 1fr;
		gap: 10px;
		padding: 12px 14px;
	}
	.metric-card {
		display: flex;
		flex-direction: column;
		justify-content: center;
		gap: 6px;
		min-width: 0;
		min-height: 62px;
		padding: 10px 11px;
		border: 1px solid #e1e8f2;
		border-radius: 8px;
		background: #f8fbff;
		overflow-wrap: anywhere;
	}
	.metric-card span { color: #52637a; font-size: 14px; font-weight: 600; line-height: 1.25; }
	.metric-card strong { color: #2d405b; font-size: 16px; font-weight: 500; font-variant-numeric: tabular-nums; }
	.overview-metrics .metric-card { min-height: 84px; }
	.overview-metrics strong { color: #2452a4; font-size: clamp(19px, 4cqi, 27px); font-weight: 600; }
	@container (max-width: 560px) {
		.metric-grid { grid-template-columns: repeat(2, minmax(0, 1fr)); }
	}
	@container (max-width: 280px) {
		.string-head { gap: 8px; padding: 10px; }
		.string-icon { display: none; }
		.metric-grid { grid-template-columns: minmax(0, 1fr); gap: 8px; padding: 8px; }
		.metric-card { padding: 8px; }
		.overview-metrics .metric-card { min-height: 70px; }
	}
	@container (min-width: 700px) {
		.string-head.has-calibration { grid-template-columns: minmax(140px, 1fr) minmax(0, 1.6fr) auto; }
		.header-calibration { grid-column: 2; grid-row: 1; }
		.has-calibration .head-actions { grid-column: 3; grid-row: 1; }
	}

	.cell-section{border-top:7px solid #f0f3f7}.cell-section-title{display:flex;align-items:center;justify-content:space-between;min-height:44px;padding:8px 13px;border-top:1px solid #e1e7ef;border-bottom:1px solid #e8edf4;background:#f6f9fd}.cell-section-title h3{margin:0;color:#2f435f;font-size:16px;font-weight:600}.cell-section-title span{color:#68778d;font-size:12px}
	.cell-toolbar{display:flex;flex-direction:column;align-items:stretch;gap:11px;padding:13px;border-bottom:1px solid #e8edf4}.tabs{display:flex;flex-wrap:wrap;min-width:0;gap:7px}.tabs button{height:44px;padding:0 15px;border:0;border-radius:9px;color:#3e516c;background:#f3f6fa;font:inherit;font-size:15px;font-weight:500;cursor:pointer;white-space:nowrap}.tabs button:hover{background:#eaf0f8}.tabs button.active{color:#1648a4;background:#e4edff;box-shadow:inset 0 0 0 1px #c5d7f8}.legend{display:flex;flex-wrap:wrap;gap:11px;min-width:0;color:#455872;font-size:13px;white-space:nowrap}.legend span{display:inline-flex;flex-shrink:0;align-items:center;gap:6px}.cell-scroll{max-height:clamp(250px,28vh,300px);padding:10px 13px;overflow:auto;scrollbar-gutter:stable}.cell-columns{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:12px;align-items:start}.cell-group{min-width:0;overflow:visible;border:1px solid #d6dfeb;border-radius:10px}.cell-group thead{position:sticky;top:0;z-index:3}.cell-group th.group-title{padding:10px 11px;border-radius:9px 9px 0 0;border-bottom:1px solid #d9e2ed;color:#344861;background:#f2f6fb;font-size:15px;font-weight:600;text-align:left}.cell-group table{width:100%;border-collapse:separate;border-spacing:0;table-layout:fixed}.cell-group th,.cell-group td{width:33.333%;overflow-wrap:anywhere;padding:9px 8px;text-align:right;font-variant-numeric:tabular-nums}.cell-group th{border-bottom:1px solid #dce4ee;color:#40536d;background:#fafcff;line-height:1.3}.cell-group th:first-child,.cell-group td:first-child{text-align:left}.cell-group td{height:46px;border-bottom:1px solid #e3e9f1;color:#253a56;line-height:1.35}.cell-group tbody tr:last-child td{border-bottom:0}.cell-group td:first-child{display:flex;align-items:center;gap:8px;color:#1e4e9d;font-weight:600}.cell-group tr.alarm td:first-child,.cell-group td.alarm-measurement{color:#a63a32;background:#fff3f2}.cell-group tr.retained td{color:#806127;background:#fff9eb}.cell-group tr.offline td{color:#58667a;background:#f4f6f8}.cell-empty{display:grid;min-height:250px;place-content:center;text-align:center}.cell-empty strong{color:#445570;font-size:15px;font-weight:500}.cell-empty span{margin-top:5px;color:#68778d;font-size:14px}.chart-block{border-top:1px solid #e7ecf3}.chart-block>header{display:flex;align-items:center;justify-content:space-between;gap:10px;padding:11px 12px 0}.chart-block h3{margin:0;color:#40516b;font-size:14px;font-weight:500}.chart-block header span{color:#68778d;font-size:13px}.chart-empty{display:grid;height:210px;place-items:center;color:#68778d;font-size:14px}
	.cell-group td.alarm-measurement { font-weight: 600; }
	.cell-group .cell-alarm-details td {
		width: auto;
		height: auto;
		padding: 7px 9px;
		color: #73362f;
		background: #fff8f7;
		font-size: 13px;
		font-weight: 400;
		line-height: 1.4;
		overflow-wrap: anywhere;
	}
	.cell-alarm-heading { margin-bottom: 2px; color: #8a4036; font-weight: 600; }
	.cell-alarm-details ul { display: grid; gap: 3px; margin: 0; padding: 0; list-style: none; }
	.cell-alarm-details li { display: flex; flex-wrap: wrap; gap: 2px 9px; }
	.cell-alarm-details li strong { color: #a63a32; }
	.cell-group th{font-size:14px;font-weight:600}
	.cell-group td{font-size:16px;font-weight:400}
	/* The two header rows stick together to .cell-scroll; no clipped ancestor or guessed title height. */
	/* Keep table-cell semantics. Flex on a <td> creates a phantom blank column in Chromium. */
	.cell-group td:first-child{display:table-cell;gap:0}.cell-id{display:inline-flex;align-items:center;gap:8px}.cell-id small{color:inherit;font-size:9px;font-weight:500;text-transform:uppercase}
	.string-title{gap:11px}.string-icon{width:42px;height:42px;flex-basis:42px}.title-line h2{font-size:20px;font-weight:600}.title-line>span{padding:4px 9px;font-size:13px}.string-title p{margin-top:5px;color:#596b83;font-size:14px}.overall-status{padding:7px 11px;font-size:13px;font-weight:500}.overall-status i,.meta-state i,.status-channels strong i,.legend i,.cell-group td:first-child i{width:8px;height:8px}
	.status-panel>header{min-height:50px;padding:10px 14px}.status-panel h3{color:#30455f;font-size:16px;font-weight:600}.status-channels{padding:14px}.status-channels>div{padding:0 9px}.status-channels span{color:#596b82;font-size:13px;line-height:1.3}.status-channels strong{gap:6px;margin-top:6px;color:#56667c;font-size:14px}.status-meta{min-height:46px;padding:0 14px;color:#52637a;font-size:13px}.meta-state{gap:6px;color:#40546f}.status-note{min-height:42px;padding:9px 14px;color:#35664d;font-size:13px;line-height:1.4}
	.chart-block>header{padding:13px 14px 0}.chart-block h3{color:#30455f;font-size:16px;font-weight:600}.chart-block header span{color:#596b82;font-size:13px}.chart-empty{height:230px;color:#596b82;font-size:14px}
	@container(max-width:620px){.status-channels{grid-template-columns:repeat(3,minmax(0,1fr));gap:12px 0}.status-channels>div:nth-child(3){border-right:0}.status-meta{grid-template-columns:1fr 1fr;gap:7px 10px;padding-top:8px;padding-bottom:8px}.status-meta>span:last-child{grid-column:1/-1}.cell-toolbar{align-items:stretch;flex-direction:column}.tabs{display:grid;width:100%;grid-template-columns:repeat(3,minmax(0,1fr))}.tabs button{min-width:0;height:auto;min-height:44px;padding:5px 7px;white-space:normal;overflow-wrap:anywhere}.cell-columns{grid-template-columns:1fr}}
	@container(max-width:470px){.status-panel>header,.string-data>header{flex-wrap:wrap}.overall-status{max-width:100%;white-space:normal}.status-meta{grid-template-columns:minmax(0,1fr)}.status-meta>span{min-width:0}.status-meta>span:last-child{grid-column:auto}.tabs{grid-template-columns:1fr}.tabs button{font-size:12px}}
	@media(max-width:680px){.cell-columns{grid-template-columns:1fr}.cell-scroll{max-height:280px}}
	button.overall-status{border:0;font-family:inherit;cursor:pointer;text-align:left}button.overall-status:hover{background:#ffe4e1}button.overall-status:focus-visible{outline:2px solid #2653ba;outline-offset:3px}
	.overall-status.unknown{color:#806127;background:#fff9eb}.overall-status.unknown i,.cell-group tr.unknown td:first-child i{background:#d9a441}.cell-group tr.unknown td{color:#806127;background:#fffdf5}
</style>
