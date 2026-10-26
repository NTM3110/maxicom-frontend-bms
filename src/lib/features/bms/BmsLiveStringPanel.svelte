<script lang="ts">
	import { BatteryCharging, ChevronLeft, ChevronRight, Download } from '@lucide/svelte';
	import BmsActiveCalibrationStatus from './BmsActiveCalibrationStatus.svelte';
	import BmsLiveCellChart from './BmsLiveCellChart.svelte';
	import { exportBmsStringRangeUrl, type BmsAlarmOccurrence, type BmsCellTelemetry, type BmsDashboardItem, type CalibrationEventDetail } from '$lib/services/bms-api';

	type CellMode='voltage'|'temperature'|'soc';
	let { item, calibration = null, alarmOccurrences = null, onOpenCalibration = () => undefined }: { item:BmsDashboardItem; calibration?:CalibrationEventDetail|null; alarmOccurrences?:BmsAlarmOccurrence[]|null; onOpenCalibration?:()=>void }=$props();
	let tab=$state<CellMode>('voltage');
	let metricScroller:HTMLDivElement;
	let cells=$derived.by(()=>{
		const returned=new Map(item.telemetry.cells.map(cell=>[cell.id,cell]));
		return Array.from({length:item.config.cellQty},(_,index)=>returned.get(index+1)??{
			id:index+1,voltage:null,temperature:null,resistance:null,ir:null,soc:null,soh:null,availabilityWarning:'No telemetry returned',measuredAtEpochMs:null,ageMs:null,quality:'UNAVAILABLE',socEstimator:null,sohEstimator:null
		} satisfies BmsCellTelemetry);
	});
	let cellGroups=$derived.by(()=>{const split=Math.ceil(cells.length/2);return[cells.slice(0,split),cells.slice(split)]});
	let apiCells=$derived(item.telemetry.cells.filter(cell=>hasMeasurement(cell)));
	let dcLevel=$derived(item.config.cellQty<=55?'110 V DC':'220 V DC');
	let activeAlarms=$derived(alarmOccurrences?.filter(alarm=>alarm.conditionActive)??[]);
	let alarmStateUncertain=$derived(!item.telemetry.monitoring||item.telemetry.monitoring.stale);
	let alarmCount=$derived(activeAlarms.filter(alarm=>alarm.alarm!=='SENSOR_MODULE_FAILURE').length+(activeAlarms.some(alarm=>alarm.alarm==='SENSOR_MODULE_FAILURE')?1:0));
	let offlineCount=$derived(cells.filter(cell=>!!cell.availabilityWarning||!hasMeasurement(cell)).length);
	let onlineCount=$derived(Math.max(0,cells.length-offlineCount));
	let stringDisconnected=$derived(!item.telemetry.active||item.telemetry.calculation.snapshotStale||[item.telemetry.summary.avgVoltage,item.telemetry.summary.avgResistance,item.telemetry.summary.stringVoltage,item.telemetry.summary.stringCurrent,item.telemetry.summary.avgTemperature].every(input=>input===null));
	let stringTone=$derived(alarmOccurrences===null?'unknown':alarmCount>0?'alarm':stringDisconnected?'offline':'normal');
	let snapshot=$derived(item.telemetry.calculation.snapshotTimestamp?new Date(item.telemetry.calculation.snapshotTimestamp).toLocaleTimeString([], {hour:'2-digit',minute:'2-digit',second:'2-digit'}):'N/A');
	let readinessTone=$derived(item.readiness?.complete?'normal':item.readiness?'pending':'offline');
	let readinessLabel=$derived(item.readiness?.complete?'Ready':item.readiness?'Starting':'Not reported');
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
	function alarmReasons(cell:BmsCellTelemetry){return activeAlarms.filter(alarm=>alarm.cellIndex===cell.id).map(alarm=>alarm.alarm.toLowerCase().replaceAll('_',' '))}
	function cellTone(cell:BmsCellTelemetry){return alarmOccurrences===null?'unknown':alarmReasons(cell).length?'alarm':cell.quality==='RETAINED'?'retained':cell.quality==='STALE'||cell.quality==='UNAVAILABLE'||!hasMeasurement(cell)?'offline':'normal'}
	function cellTitle(cell:BmsCellTelemetry){const age=cell.ageMs===null?'':` · ${Math.floor(cell.ageMs/1000)}s old`;return alarmOccurrences===null?'Alarm status unavailable':alarmReasons(cell).length?`${alarmStateUncertain?'Last known active: ':'Active: '}${alarmReasons(cell).join(', ')} · ${cell.quality}${age}`:cell.availabilityWarning?`${cell.quality}${age} · ${cell.availabilityWarning}`:cell.quality==='FRESH'?'Fresh':`${cell.quality}${age}`}
	function qualityLabel(cell:BmsCellTelemetry){return cell.quality==='FRESH'?'':cell.quality==='RETAINED'?'Retained':cell.quality==='STALE'?'Stale':'N/A'}
	function rangeLabel(group:BmsCellTelemetry[]){return group.length?`Cells ${group[0].id}–${group[group.length-1].id}`:'No cells'}
	function cellPower(cell:BmsCellTelemetry){const current=item.telemetry.summary.stringCurrent;return cell.voltage===null||current===null?null:cell.voltage*current}
	function firstValue(cell:BmsCellTelemetry){return tab==='voltage'?value(cell.voltage,3):tab==='temperature'?value(cell.temperature,1):value(cell.soc,1)}
	function secondValue(cell:BmsCellTelemetry){return tab==='voltage'?value(cell.resistance,1):tab==='temperature'?value(cellPower(cell),2):value(cell.soh,1)}
	function measured(input:number|null|undefined,digits:number,unit:string){return input===null||input===undefined?'—':`${input.toFixed(digits)} ${unit}`}
	function configured(input:number,digits:number,unit:string){return !Number.isFinite(input)||input<=0?'N/A':`${input.toFixed(digits)} ${unit}`}
	function extreme(index:number|null,valueInput:number|null,digits:number,unit:string){return index===null||valueInput===null?'—':`Cell ${index} · ${valueInput.toFixed(digits)} ${unit}`}
	function channelAvailable(input:number|null){return item.telemetry.active&&!item.telemetry.calculation.snapshotStale&&input!==null}
	function scrollMetrics(direction:-1|1){metricScroller?.scrollBy({left:direction*Math.max(260,metricScroller.clientWidth*.72),behavior:'smooth'})}
	function exportLastDay(){const end=new Date(),start=new Date(end.getTime()-86400000);const local=(date:Date)=>new Date(date.getTime()-date.getTimezoneOffset()*60000).toISOString().slice(0,16);const link=document.createElement('a');link.href=exportBmsStringRangeUrl(String(item.config.stringIndex),local(start),local(end));link.download='';link.click()}
</script>

<article class="string-panel">
	<header class="string-head">
		<div class="string-title"><span class="string-icon"><BatteryCharging size={18}/></span><div><div class="title-line"><h2>{item.config.id}</h2><span>{dcLevel}</span>{#if calibration}<span class:attention={calibration.status!=='ACTIVE'} class="calibrating"><i></i>Calibration · {calibration.status.replaceAll('_',' ')}</span>{/if}</div><p>{item.config.cellBrand || 'Unknown brand'} · {item.config.cellModel || 'Unknown model'} · {item.config.cellQty} cells · {onlineCount} online</p></div></div>
		<div class="head-actions"><button type="button" title="Export the latest 24 hours" onclick={exportLastDay}><Download size={14}/>Export 24h</button></div>
	</header>
	{#if calibration}<BmsActiveCalibrationStatus event={calibration} {item} onOpen={onOpenCalibration}/>{/if}

	<section class="status-panel">
		<header><h3>String status</h3><span class={`overall-status ${stringTone}`}><i></i>{stringTone==='unknown'?'Alarm status unavailable':stringTone==='alarm'?`${alarmCount} ${alarmStateUncertain?'last known active':'active'} alarm${alarmCount===1?'':'s'}`:stringTone==='offline'?'No telemetry':'Live API'}</span></header>
		<div class="status-channels">
			<div class:live={channelAvailable(item.telemetry.summary.avgVoltage)}><span>Cell voltage</span><strong><i></i>{channelAvailable(item.telemetry.summary.avgVoltage)?'On':'Off'}</strong></div>
			<div class:live={channelAvailable(item.telemetry.summary.avgResistance)}><span>Resistance</span><strong><i></i>{channelAvailable(item.telemetry.summary.avgResistance)?'On':'Off'}</strong></div>
			<div class:live={channelAvailable(item.telemetry.summary.stringVoltage)}><span>String voltage</span><strong><i></i>{channelAvailable(item.telemetry.summary.stringVoltage)?'On':'Off'}</strong></div>
			<div class:live={channelAvailable(item.telemetry.summary.stringCurrent)}><span>Current</span><strong><i></i>{channelAvailable(item.telemetry.summary.stringCurrent)?'On':'Off'}</strong></div>
			<div class:live={channelAvailable(item.telemetry.summary.avgTemperature)}><span>Temperature</span><strong><i></i>{channelAvailable(item.telemetry.summary.avgTemperature)?'On':'Off'}</strong></div>
			<div class:live={channelAvailable(item.telemetry.summary.stringSoC)||channelAvailable(item.telemetry.summary.stringSoH)}><span>SOC / SOH</span><strong><i></i>{channelAvailable(item.telemetry.summary.stringSoC)||channelAvailable(item.telemetry.summary.stringSoH)?'On':'Off'}</strong></div>
		</div>
		<div class="status-meta">
			<span class={`meta-state ${readinessTone}`}><i></i>Readiness: {readinessLabel}</span>
			<span>TA {item.readiness?.successfulTaIds.length??0}/{item.readiness?.expectedCellCount??item.config.cellQty} · TC {item.readiness?.tcState??'N/A'}</span>
			<span>Snapshot {item.telemetry.calculation.snapshotSequence??'N/A'} · Updated {snapshot}</span>
		</div>
		{#if diagnosticMessage}<div class="status-note warning" title={diagnosticMessage}>{diagnosticMessage}</div>{/if}
		{#if estimatorMessage}<div class:warning={item.telemetry.summary.sohEstimator?.quality!=='AUTHORITATIVE'} class="status-note" title={estimatorMessage}>{estimatorMessage}</div>{/if}
	</section>

	<section class="string-data">
		<header><h3>String Data</h3><span>Rated capacity {configured(item.config.ratedCapacity,0,'Ah')}</span></header>
		<div class="metric-carousel">
			<button class="metric-arrow" type="button" aria-label="Show previous string data" title="Previous data" onclick={()=>scrollMetrics(-1)}><ChevronLeft size={18}/></button>
			<div class="metric-scroll" bind:this={metricScroller} tabindex="0" aria-label="Scrollable string measurements">
				<div class="metric-card primary"><span>String Vol (V)</span><strong>{value(item.telemetry.summary.stringVoltage,2)}</strong></div>
				<div class="metric-card primary"><span>Midpoint Left (V)</span><strong>{value(item.telemetry.summary.midpointLeftVoltage,2)}</strong></div>
				<div class="metric-card primary"><span>Midpoint Right (V)</span><strong>{value(item.telemetry.summary.midpointRightVoltage,2)}</strong></div>
				<div class="metric-card primary"><span>Current (A)</span><strong>{value(item.telemetry.summary.stringCurrent,2)}</strong></div>
				<div class="metric-card"><span>Ambient (°C)</span><strong>{value(item.telemetry.summary.ambientTemperature,1)}</strong></div>
				<div class="metric-card"><span>String SoC (%)</span><strong>{value(item.telemetry.summary.stringSoC,1)}</strong></div>
				<div class="metric-card"><span>String SoH (%)</span><strong>{value(item.telemetry.summary.stringSoH,1)}</strong></div>
				<div class="metric-card"><span>Avg Vol (V)</span><strong>{value(item.telemetry.summary.avgVoltage,3)}</strong></div>
				<div class="metric-card"><span>Avg Temp (°C)</span><strong>{value(item.telemetry.summary.avgTemperature,1)}</strong></div>
				<div class="metric-card"><span>Avg Rst (µΩ)</span><strong>{value(item.telemetry.summary.avgResistance,1)}</strong></div>
				<div class="metric-card extreme"><span>Max Vol</span><strong>{extreme(item.telemetry.summary.maxVoltageCellIndex,item.telemetry.summary.maxVoltage,3,'V')}</strong></div>
				<div class="metric-card extreme"><span>Min Vol</span><strong>{extreme(item.telemetry.summary.minVoltageCellIndex,item.telemetry.summary.minVoltage,3,'V')}</strong></div>
				<div class="metric-card extreme"><span>Max Temp</span><strong>{extreme(item.telemetry.summary.maxTemperatureCellIndex,item.telemetry.summary.maxTemperature,1,'°C')}</strong></div>
				<div class="metric-card extreme"><span>Min Temp</span><strong>{extreme(item.telemetry.summary.minTemperatureCellIndex,item.telemetry.summary.minTemperature,1,'°C')}</strong></div>
				<div class="metric-card extreme"><span>Max Rst</span><strong>{extreme(item.telemetry.summary.maxResistanceCellIndex,item.telemetry.summary.maxResistance,1,'µΩ')}</strong></div>
				<div class="metric-card extreme"><span>Min Rst</span><strong>{extreme(item.telemetry.summary.minResistanceCellIndex,item.telemetry.summary.minResistance,1,'µΩ')}</strong></div>
			</div>
			<button class="metric-arrow" type="button" aria-label="Show more string data" title="More data" onclick={()=>scrollMetrics(1)}><ChevronRight size={18}/></button>
		</div>
	</section>

	<div class="cell-section">
		<header class="cell-section-title"><h3>Cell Data</h3><span>{cells.length} cells</span></header>
		<div class="cell-toolbar"><nav class="tabs" aria-label="Cell measurement"><button class:active={tab==='voltage'} onclick={()=>tab='voltage'}>Voltage / Resistance</button><button class:active={tab==='temperature'} onclick={()=>tab='temperature'}>Temperature / Power</button><button class:active={tab==='soc'} onclick={()=>tab='soc'}>SOC / SOH</button></nav><div class="legend"><span><i class="normal"></i>Fresh</span><span><i class="retained"></i>Retained</span><span><i class="alarm"></i>Alarm</span><span><i class="offline"></i>Stale / unavailable</span></div></div>
		{#if cells.length}
			<div class="cell-scroll">
				<div class="cell-columns">
					{#each cellGroups as group}
						<section class="cell-group">
							<h4>{rangeLabel(group)}</h4>
							<table>
								<thead><tr><th>Cell</th>{#if tab==='voltage'}<th>Voltage (V)</th><th>Resistance (µΩ)</th>{:else if tab==='temperature'}<th>Temperature (°C)</th><th>Power (W)</th>{:else}<th>SOC (%)</th><th>SOH (%)</th>{/if}</tr></thead>
								<tbody>{#each group as cell (cell.id)}<tr class={cellTone(cell)} title={cellTitle(cell)}><td><span class="cell-id"><i></i>{cell.id}{#if qualityLabel(cell)}<small>{qualityLabel(cell)}</small>{/if}</span></td><td>{firstValue(cell)}</td><td>{secondValue(cell)}</td></tr>{/each}</tbody>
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
</article>

<style>
	.string-panel{container-type:inline-size;min-width:0;overflow:hidden;border:1px solid #dfe6f0;border-radius:13px;background:#fff;box-shadow:0 7px 22px rgba(35,54,89,.045)}.string-head{display:flex;align-items:center;justify-content:space-between;gap:16px;min-height:68px;padding:14px 15px;border-bottom:1px solid #e8edf4}.string-title{display:flex;align-items:center;gap:10px;min-width:0}.string-title>div{min-width:0}.string-icon{display:grid;flex:0 0 38px;width:38px;height:38px;place-items:center;border-radius:9px;color:#2653ba;background:#eaf0ff}.title-line{display:flex;align-items:center;gap:8px}.title-line h2{margin:0;overflow:hidden;color:#253956;font-size:17px;font-weight:500;text-overflow:ellipsis;white-space:nowrap}.title-line>span{padding:3px 8px;border-radius:10px;color:#40619a;background:#eef3fb;font-size:11px;white-space:nowrap}.title-line>.calibrating{display:inline-flex;align-items:center;gap:5px;color:#28603f;background:#eaf7ef}.calibrating>i{width:6px;height:6px;border-radius:50%;background:#38a668;animation:calibration-pulse 1.5s ease-in-out infinite}.title-line>.calibrating.attention{color:#86601f;background:#fff3dc}.calibrating.attention>i{background:#d79b35}.string-title p{margin:4px 0 0;overflow:hidden;color:#6f7d91;font-size:12px;text-overflow:ellipsis;white-space:nowrap}.head-actions{display:flex;align-items:center}.head-actions button{display:inline-flex;align-items:center;gap:6px;height:36px;padding:0 11px;border:1px solid #d9e2ef;border-radius:7px;color:#36588f;background:#fff;font:inherit;font-size:12px;cursor:pointer;white-space:nowrap}.head-actions button:hover{border-color:#c6d4e8;background:#f5f8fc}.overall-status{display:inline-flex;align-items:center;gap:6px;padding:6px 10px;border-radius:13px;font-size:11px;white-space:nowrap}.overall-status i,.meta-state i,.status-channels strong i,.legend i,.cell-group td:first-child i{width:7px;height:7px;border-radius:50%}.overall-status.normal{color:#267449;background:#e9f7ee}.overall-status.normal i,.meta-state.normal i,.status-channels .live strong i,.legend i.normal,.cell-group tr.normal td:first-child i{background:#39a867}.overall-status.alarm{color:#a93a31;background:#fff0ef}.overall-status.alarm i,.legend i.alarm,.cell-group tr.alarm td:first-child i{background:#d8473e}.overall-status.offline{color:#687588;background:#eef1f5}.overall-status.offline i,.meta-state.offline i,.legend i.offline,.cell-group tr.offline td:first-child i{background:#98a3b2}.legend i.retained,.cell-group tr.retained td:first-child i{background:#d99b2b}.meta-state.pending i{background:#dfa83e}@keyframes calibration-pulse{50%{opacity:.4}}
	.status-panel{border-bottom:1px solid #e4eaf2;background:#fbfcfe}.status-panel>header,.string-data>header{display:flex;align-items:center;justify-content:space-between;gap:10px;min-height:43px;padding:9px 13px}.status-panel>header{border-bottom:1px solid #e9eef5;background:#f6f9fd}.status-panel h3{margin:0;color:#354862;font-size:13px;font-weight:500}.string-data h3{margin:0;color:#2f435f;font-size:16px;font-weight:600}.status-channels{display:grid;grid-template-columns:repeat(6,minmax(0,1fr));padding:12px;background:#fff}.status-channels>div{min-width:0;padding:0 8px;border-right:1px solid #e8edf4}.status-channels>div:first-child{padding-left:0}.status-channels>div:last-child{padding-right:0;border-right:0}.status-channels span,.status-channels strong{display:block}.status-channels span{overflow:hidden;color:#758399;font-size:11px;line-height:1.25;text-overflow:ellipsis;white-space:nowrap}.status-channels strong{display:flex;align-items:center;gap:5px;margin-top:5px;color:#6d7889;font-size:12px;font-weight:500}.status-channels strong i{background:#a4aeba}.status-channels .live strong{color:#28744d}.status-meta{display:grid;grid-template-columns:1fr 1.15fr 1.35fr;align-items:center;min-height:38px;padding:0 12px;border-top:1px solid #edf1f5;color:#617086;background:#f8fafd;font-size:11px}.status-meta>span{overflow:hidden;padding-right:8px;text-overflow:ellipsis;white-space:nowrap}.meta-state{display:inline-flex!important;align-items:center;gap:5px;color:#4b5e77;font-weight:500}.status-note{display:flex;align-items:center;min-height:34px;padding:7px 12px;border-top:1px solid #e7efe9;overflow:hidden;color:#406b55;background:#f4faf6;font-size:11px;line-height:1.35;text-overflow:ellipsis;white-space:nowrap}.status-note.warning{border-color:#efdfb8;color:#806127;background:#fff9eb}
	.string-data{border-bottom:0}.string-data>header{min-height:43px;padding:8px 13px;border-top:1px solid #e8edf4;border-bottom:1px solid #e8edf4;background:#f6f9fd}.string-data header span{color:#68778d;font-size:12px}.metric-carousel{display:grid;grid-template-columns:38px minmax(0,1fr) 38px;align-items:center;background:#fff}.metric-scroll{display:flex;min-width:0;padding:7px 0;overflow-x:auto;overscroll-behavior-inline:contain;scroll-behavior:smooth;scroll-snap-type:x proximity;scrollbar-width:thin;scrollbar-color:#c8d2df transparent}.metric-scroll::-webkit-scrollbar{height:4px}.metric-scroll::-webkit-scrollbar-thumb{border-radius:6px;background:#c8d2df}.metric-card{display:flex;flex:0 0 132px;min-width:0;min-height:54px;padding:7px 11px;scroll-snap-align:start;flex-direction:column;justify-content:center;border-right:1px solid #e7ecf3;background:#fff}.metric-card:first-child{border-left:1px solid #e7ecf3}.metric-card span{overflow:hidden;color:#66758a;font-size:11px;line-height:1.2;text-overflow:ellipsis;white-space:nowrap}.metric-card strong{margin-top:5px;overflow:hidden;color:#2d405b;font-size:14px;font-weight:600;font-variant-numeric:tabular-nums;text-overflow:ellipsis;white-space:nowrap}.metric-card.primary strong{color:#2452a4}.metric-card.extreme{flex-basis:158px}.metric-card.extreme strong{font-size:13px}.metric-arrow{display:grid;width:27px;height:27px;margin:auto;padding:0;place-items:center;border:1px solid #d8e2ef;border-radius:50%;color:#315b9a;background:#fff;font:inherit;cursor:pointer}.metric-arrow:hover{border-color:#bfcde1;color:#1648a4;background:#f2f6fc}.metric-arrow:focus-visible{z-index:1;outline:2px solid #2d67c7;outline-offset:2px}
	.cell-section{border-top:7px solid #f0f3f7}.cell-section-title{display:flex;align-items:center;justify-content:space-between;min-height:44px;padding:8px 13px;border-top:1px solid #e1e7ef;border-bottom:1px solid #e8edf4;background:#f6f9fd}.cell-section-title h3{margin:0;color:#2f435f;font-size:16px;font-weight:600}.cell-section-title span{color:#68778d;font-size:12px}
	.cell-toolbar{display:flex;align-items:center;justify-content:space-between;gap:11px;padding:13px;border-bottom:1px solid #e8edf4}.tabs{display:flex;min-width:0;gap:7px}.tabs button{height:44px;padding:0 15px;border:0;border-radius:9px;color:#3e516c;background:#f3f6fa;font:inherit;font-size:15px;font-weight:500;cursor:pointer;white-space:nowrap}.tabs button:hover{background:#eaf0f8}.tabs button.active{color:#1648a4;background:#e4edff;box-shadow:inset 0 0 0 1px #c5d7f8}.legend{display:flex;gap:11px;color:#455872;font-size:13px;white-space:nowrap}.legend span{display:inline-flex;align-items:center;gap:6px}.cell-scroll{max-height:clamp(250px,28vh,300px);padding:10px 13px;overflow:auto;scrollbar-gutter:stable}.cell-columns{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:12px;align-items:start}.cell-group{min-width:0;overflow:hidden;border:1px solid #d6dfeb;border-radius:10px}.cell-group h4{position:sticky;z-index:3;top:0;margin:0;padding:10px 11px;border-bottom:1px solid #d9e2ed;color:#344861;background:#f2f6fb;font-size:15px;font-weight:600}.cell-group table{width:100%;border-collapse:collapse;table-layout:fixed}.cell-group th,.cell-group td{width:33.333%;padding:9px 8px;text-align:right;font-variant-numeric:tabular-nums}.cell-group th{position:sticky;z-index:2;top:39px;border-bottom:1px solid #dce4ee;color:#40536d;background:#fafcff;font-size:14px;font-weight:600;line-height:1.3}.cell-group th:first-child,.cell-group td:first-child{text-align:left}.cell-group td{height:46px;border-bottom:1px solid #e3e9f1;color:#253a56;font-size:16px;line-height:1.35}.cell-group tbody tr:last-child td{border-bottom:0}.cell-group td:first-child{display:flex;align-items:center;gap:8px;color:#1e4e9d;font-weight:600}.cell-group tr.alarm td{color:#a63a32;background:#fff3f2}.cell-group tr.retained td{color:#806127;background:#fff9eb}.cell-group tr.offline td{color:#58667a;background:#f4f6f8}.cell-empty{display:grid;min-height:250px;place-content:center;text-align:center}.cell-empty strong{color:#445570;font-size:15px;font-weight:500}.cell-empty span{margin-top:5px;color:#68778d;font-size:14px}.chart-block{border-top:1px solid #e7ecf3}.chart-block>header{display:flex;align-items:center;justify-content:space-between;gap:10px;padding:11px 12px 0}.chart-block h3{margin:0;color:#40516b;font-size:14px;font-weight:500}.chart-block header span{color:#68778d;font-size:13px}.chart-empty{display:grid;height:210px;place-items:center;color:#68778d;font-size:14px}
	/* Keep table-cell semantics. Flex on a <td> creates a phantom blank column in Chromium. */
	.cell-group td:first-child{display:table-cell;gap:0}.cell-id{display:inline-flex;align-items:center;gap:8px}.cell-id small{color:inherit;font-size:9px;font-weight:500;text-transform:uppercase}
	.string-head{min-height:76px;padding:15px 16px}.string-title{gap:11px}.string-icon{width:42px;height:42px;flex-basis:42px}.title-line h2{font-size:20px;font-weight:600}.title-line>span{padding:4px 9px;font-size:13px}.string-title p{margin-top:5px;color:#596b83;font-size:14px}.head-actions button{height:40px;padding:0 12px;font-size:14px}.overall-status{padding:7px 11px;font-size:13px;font-weight:500}.overall-status i,.meta-state i,.status-channels strong i,.legend i,.cell-group td:first-child i{width:8px;height:8px}
	.status-panel>header{min-height:50px;padding:10px 14px}.status-panel h3{color:#30455f;font-size:16px;font-weight:600}.status-channels{padding:14px}.status-channels>div{padding:0 9px}.status-channels span{color:#596b82;font-size:13px;line-height:1.3}.status-channels strong{gap:6px;margin-top:6px;color:#56667c;font-size:14px}.status-meta{min-height:46px;padding:0 14px;color:#52637a;font-size:13px}.meta-state{gap:6px;color:#40546f}.status-note{min-height:42px;padding:9px 14px;color:#35664d;font-size:13px;line-height:1.4}
	.chart-block>header{padding:13px 14px 0}.chart-block h3{color:#30455f;font-size:16px;font-weight:600}.chart-block header span{color:#596b82;font-size:13px}.chart-empty{height:230px;color:#596b82;font-size:14px}
	@container(max-width:620px){.status-channels{grid-template-columns:repeat(3,minmax(0,1fr));gap:12px 0}.status-channels>div:nth-child(3){border-right:0}.status-meta{grid-template-columns:1fr 1fr;gap:7px 10px;padding-top:8px;padding-bottom:8px}.status-meta>span:last-child{grid-column:1/-1}.cell-toolbar{align-items:stretch;flex-direction:column}.tabs{display:grid;width:100%;grid-template-columns:repeat(3,minmax(0,1fr))}.tabs button{padding:0 7px}.legend{align-self:flex-end}.cell-columns{grid-template-columns:1fr}}
	@container(max-width:470px){.tabs{grid-template-columns:1fr}.tabs button{font-size:12px}.metric-carousel{grid-template-columns:34px minmax(0,1fr) 34px}.metric-arrow{width:26px;height:26px}.metric-card{flex-basis:128px}}
	@media(max-width:680px){.string-head{align-items:flex-start;flex-direction:column}.head-actions{width:100%;justify-content:space-between}.cell-columns{grid-template-columns:1fr}.cell-scroll{max-height:280px}.legend{flex-wrap:wrap}}
	.overall-status.unknown{color:#806127;background:#fff9eb}.overall-status.unknown i,.cell-group tr.unknown td:first-child i{background:#d9a441}.cell-group tr.unknown td{color:#806127;background:#fffdf5}
</style>
