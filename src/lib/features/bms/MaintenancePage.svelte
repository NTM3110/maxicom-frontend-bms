<script lang="ts">
	import { currentAppUser } from '$lib/services/app-auth';
	import IdleReturnSettingsCard from './IdleReturnSettingsCard.svelte';
	import ExportRetentionPanel from './ExportRetentionPanel.svelte';
	import HistoryRetentionPanel from './HistoryRetentionPanel.svelte';
	import type { IdleReturnSettings } from '$lib/services/bms-idle-return';

	let { idleReturn, onIdleReturnSaved }: {
		idleReturn?: IdleReturnSettings | null;
		onIdleReturnSaved?: (value: IdleReturnSettings) => void;
	} = $props();
	import{onMount,untrack}from'svelte';import{Download,Power,RefreshCw,Save,Search,Settings2,Square,Upload,Wifi,Wrench}from'@lucide/svelte';import{BmsTransportError,DEFAULT_TA_SCAN_TIMEOUT_MS,connectWifi,exportBmsConfigurationUrl,getBmsPrincipal,getMaintenanceStatus,getWifiStatus,hasBmsSession,importBmsConfiguration,listMaintenanceStrings,listBmsSerialPorts,rebootBms,restartBmsKiosk,resetBmsConfiguration,scanWifi,startAddressChangeTask,startIrTask,startTcTask,stopMaintenanceTask,type AddressTaskStatus,type IrTaskStatus,type MaintenanceString,type BmsSerialPort,type TcTaskStatus,type WifiNetwork,type WifiStatus}from'$lib/services/bms-api';
	import Card from './MaintenanceCard.svelte';import PanelHead from './MaintenancePanelHead.svelte';import Status from './MaintenanceStatus.svelte';import Result from './MaintenanceResult.svelte';import Log from './MaintenanceLog.svelte';
	const tabs:[typeof tab,string][]= [['system','System'],['data','Data cleanup'],['wifi','WiFi'],['ir','IR Test'],['tc','Calibrate TC'],['address','Module Address']];
	let isAdmin = $state(false), restartingKiosk = $state(false), restartError = $state('');
	let restartDialog = $state<HTMLDialogElement>();
	let tab=$state<'system'|'data'|'wifi'|'ir'|'tc'|'address'>('system'),notice=$state(''),error=$state(''),busy=$state(false);let fileInput=$state<HTMLInputElement>();let wifi=$state<WifiStatus|null>(null),networks=$state<WifiNetwork[]>([]),passwordNetwork=$state<WifiNetwork|null>(null),wifiPassword=$state('');let strings=$state<MaintenanceString[]>([]),ports=$state<BmsSerialPort[]>([]),bridgeId=$state(''),tc=$state<TcTaskStatus|null>(null);let address=$state<AddressTaskStatus|null>(null),moduleType=$state<'TA'|'TC'>('TA'),oldId=$state(1),newId=$state(1);
	const tcSettingsKey = 'bms.maintenance.tc-settings';
	let tcSettingsReady = $state(false);
	let tcBridgeId = $state('');
	let tcRange = $state<number | undefined>(500);
	let selectedTcPort = $derived(ports.find(port => port.id === tcBridgeId));
	const tcResult = $derived(tc?.bridgeId === tcBridgeId && tc?.type?.startsWith('tc-') ? tc : null);
	const rangeAmps = $derived(tcResult?.transformerRangeAmps ?? (tcResult?.transformerRange == null ? null : tcResult.transformerRange / 10));
	const irSessionIds = [1, 2] as const;
	const irSettingsKey = 'bms.maintenance.ir-settings';
	let irSettingsReady = $state(false);
	let irSessionId = $state<1 | 2>(1);
	function irSession() {
		return { bridgeId: '', start: 1, end: 108, loops: 3, rest: 0, timeout: DEFAULT_TA_SCAN_TIMEOUT_MS, stopPending: false, status: null as IrTaskStatus | null };
	}
	let irSessions = $state({ 1: irSession(), 2: irSession() });
	let irForm = $derived(irSessions[irSessionId]);
	let ir = $derived(irForm.status?.type?.startsWith('ir-') ? irForm.status : null);
	let irState = $derived(irForm.stopPending ? 'stopping' : ir?.state ?? (irForm.status ? 'idle' : 'loading'));
	let irStatusesReady = $derived(irSessionIds.every(id => irSessions[id].status !== null));
	let otherIr = $derived(irSessions[irSessionId === 1 ? 2 : 1].status);
	let selectedIrPort = $derived(ports.find(port => port.id === irForm.bridgeId));
	let selectedIrPortBusy = $derived(selectedIrPort ? portBusy(selectedIrPort) : false);
	let irStatusGeneration = 0;
	const irStatusRequests: Partial<Record<1 | 2, number>> = {};

	function irSettings({ bridgeId, start, end, loops, rest, timeout }: ReturnType<typeof irSession>) {
		return { bridgeId, start, end, loops, rest, timeout };
	}

	function restoreIrSettings() {
		try {
			const saved = JSON.parse(localStorage.getItem(irSettingsKey) ?? 'null');
			if (saved?.selectedSession === 1 || saved?.selectedSession === 2) {
				irSessionId = saved.selectedSession;
			}
			for (const id of irSessionIds) {
				const settings = saved?.sessions?.[id];
				if (!settings) continue;
				const form = irSessions[id];
				if (['', 'modbus0', 'modbus1', 'modbus2'].includes(settings.bridgeId)) {
					form.bridgeId = settings.bridgeId;
				}
				for (const field of ['start', 'end', 'loops', 'rest', 'timeout'] as const) {
					if (Number.isInteger(settings[field])) form[field] = settings[field];
				}
			}
		} catch {
			// The page can still use defaults if browser storage is unavailable.
		}
	}

	$effect(() => {
		if (!irSettingsReady) return;
		const saved = {
			selectedSession: irSessionId,
			sessions: { 1: irSettings(irSessions[1]), 2: irSettings(irSessions[2]) }
		};
		try {
			localStorage.setItem(irSettingsKey, JSON.stringify(saved));
		} catch {
			// Keep the current settings in memory if the browser blocks storage.
		}
	});

	function tcRangeRegister(amperes: unknown) {
		if (typeof amperes !== 'number') return undefined;
		const raw = Math.round(amperes * 10);
		return raw >= 0 && raw <= 65535 && amperes === raw / 10 ? raw : undefined;
	}

	function restoreTcSettings() {
		try {
			const saved = JSON.parse(localStorage.getItem(tcSettingsKey) ?? 'null');
			if (['', 'modbus0', 'modbus1', 'modbus2'].includes(saved?.bridgeId)) tcBridgeId = saved.bridgeId;
			if (tcRangeRegister(saved?.rangeAmps) !== undefined) tcRange = saved.rangeAmps;
		} catch {
			// The page can still use defaults if browser storage is unavailable.
		}
	}

	$effect(() => {
		if (!tcSettingsReady) return;
		const saved = { bridgeId: tcBridgeId, rangeAmps: tcRange };
		try {
			localStorage.setItem(tcSettingsKey, JSON.stringify(saved));
		} catch {
			// Keep the current settings in memory if the browser blocks storage.
		}
	});

	onMount(()=>{if(!hasBmsSession())return;void load();const timer=setInterval(()=>{void statuses()},2000);return()=>clearInterval(timer)});
	$effect(()=>{tab;untrack(() => void statuses())});
	async function load() {
		// Keep the recovery control reachable if a cached transport has stopped answering.
		// This controls presentation only; the restart endpoint reauthorizes the session.
		isAdmin = currentAppUser()?.roles?.includes('PLATFORM_ADMIN') === true;
		void getBmsPrincipal().then(principal => isAdmin = principal?.roles.includes('PLATFORM_ADMIN') === true)
			.catch(cause => { if (!(cause instanceof BmsTransportError)) isAdmin = false; });
		void getWifiStatus().then(value => wifi = value).catch(() => {});
		try {
			[strings, ports] = await Promise.all([listMaintenanceStrings(), listBmsSerialPorts()]);
			ports = ports.filter(port => ['modbus0', 'modbus1', 'modbus2'].includes(port.id));
			bridgeId = ports[0]?.id ?? '';
			tcBridgeId = bridgeId;
			irSessions[1].bridgeId = bridgeId;
			irSessions[2].bridgeId = ports.find(port => port.port !== ports[0]?.port)?.id ?? '';
			selectString(strings[0]?.stringIndex ?? 1);
		} catch (e) {
			error = msg(e);
		} finally {
			restoreIrSettings();
			irSettingsReady = true;
			restoreTcSettings();
			tcSettingsReady = true;
		}
		await statuses();
	}

	async function statuses(){if(!hasBmsSession()||busy)return;try{if(tab==='ir' && irSettingsReady)await refreshIrStatuses();else if(tab==='tc')tc=await getMaintenanceStatus<TcTaskStatus>();else if(tab==='address')address=await getMaintenanceStatus<AddressTaskStatus>();}catch{}}
	function selectString(index:number){const s=strings.find(v=>v.stringIndex===Number(index));if(s){for(const id of irSessionIds){irSessions[id].start=s.startTaUnitId;irSessions[id].end=s.startTaUnitId+s.cellQty-1;}oldId=moduleType==='TA'?s.startTaUnitId:206;newId=oldId}}
	async function run(action:()=>Promise<unknown>,success:string){busy=true;error='';try{if(hasBmsSession())await action();notice=hasBmsSession()?success:'API payload is ready; authenticate to submit it.'}catch(e){error=msg(e)}finally{busy=false;await statuses()}}function msg(e:unknown){return e instanceof Error?e.message:'Request failed.'}
	async function importFile(e:Event){const file=(e.currentTarget as HTMLInputElement).files?.[0];if(file)await run(()=>importBmsConfiguration(file),'Configuration imported successfully.')}
	function exportConfig(){const a=document.createElement('a');a.href=exportBmsConfigurationUrl();a.download='';a.click();notice='Export initiated.'}
	async function reset(){if(confirm('WARNING: This deletes all battery string configurations and data. Continue?'))await run(resetBmsConfiguration,'Reset successful. Reboot is required.')}
	async function reboot(){if(confirm('Are you sure you want to reboot the device?'))await run(rebootBms,'Reboot command sent.')}
	function showRestartConfirmation() {
		if (!isAdmin || busy || restartingKiosk || !hasBmsSession()) return;
		restartError = '';
		restartDialog?.showModal();
	}
	async function restartKiosk() {
		if (!isAdmin || busy || restartingKiosk || !hasBmsSession() || !restartDialog?.open) return;
		restartingKiosk = true; busy = true; restartError = ''; error = ''; notice = '';
		try {
			await restartBmsKiosk();
			error = '';
			notice = 'Kiosk browser restart requested. The local screen will reopen shortly.';
			restartDialog.close();
		} catch (cause) { restartError = msg(cause); }
		finally { restartingKiosk = false; busy = false; }
	}
	async function scan(){await run(async()=>{networks=await scanWifi()},'WiFi scan completed.')}
	async function connect(network:WifiNetwork,password?:string){await run(async()=>{await connectWifi(network.ssid,network.bssid,password);wifi=await getWifiStatus();networks=await scanWifi()},`Connected to ${network.ssid}.`);passwordNetwork=null;wifiPassword=''}
	async function refreshIrStatuses() {
		const generation = irStatusGeneration;
		await Promise.allSettled(irSessionIds.map(async id => {
			if (irStatusRequests[id] === generation) return;
			irStatusRequests[id] = generation;
			try {
				const status = await getMaintenanceStatus<IrTaskStatus>(id);
				if (generation === irStatusGeneration) irSessions[id].status = status;
			} finally {
				if (irStatusRequests[id] === generation) delete irStatusRequests[id];
			}
		}));
	}
	function portBusy(port: BmsSerialPort) {
		return Boolean(otherIr?.running && (otherIr.bridgeId === port.id || otherIr.serialPort === port.port));
	}

	async function startIr(action: 'activate' | 'scan') {
		const id = irSessionId;
		const form = irSessions[id];
		const { start, end, loops, timeout, rest, bridgeId } = form;
		if (!Number.isInteger(start) || !Number.isInteger(end) || start < 1 || end > 247 || start > end) {
			error = 'Start and End ID must be whole numbers from 1 to 247; Start must not exceed End.';
			return;
		}
		if (action === 'scan' && (!Number.isInteger(loops) || loops < 1 || loops > 10)) {
			error = 'Scan loops must be a whole number from 1 to 10.';
			return;
		}
		if (action === 'scan' && (!Number.isInteger(timeout) || timeout < 10 || timeout > 10000)) {
			error = 'Response timeout must be a whole number from 10 to 10000 ms.';
			return;
		}
		if (action === 'scan' && (!Number.isInteger(rest) || rest < 0 || rest > 20000)) {
			error = 'Module rest must be a whole number from 0 to 20000 ms.';
			return;
		}
		++irStatusGeneration;
		await run(async () => {
			form.status = await startIrTask(action, bridgeId, start, end, action === 'scan' ? loops : 1, rest, timeout, id);
		}, `IR session ${id} started.`);
	}
	async function stopIr() {
		const id = irSessionId;
		const form = irSessions[id];
		++irStatusGeneration;
		form.stopPending = true;
		await run(async () => {
			try {
				form.status = await stopMaintenanceTask<IrTaskStatus>(id);
			} finally {
				form.stopPending = false;
			}
		}, `Stop requested for IR session ${id}.`);
	}
	async function stopTask() {
		await run(() => stopMaintenanceTask(), 'Stop requested.');
	}
	async function startTc(action: 'read-range' | 'write-range' | 'read-current') {
		const port = selectedTcPort;
		if (!port) {
			error = 'Select an available serial port for TC maintenance.';
			return;
		}
		let value: number | undefined;
		if (action === 'write-range') {
			value = tcRangeRegister(tcRange);
			if (value === undefined) {
				error = 'Transformer range must be between 0 and 6553.5 A in steps of 0.1 A.';
				return;
			}
		}
		await run(() => startTcTask(action, port.id, value), 'TC maintenance started; polling is temporarily paused.');
	}
	function selectModuleType(value:'TA'|'TC'){moduleType=value;oldId=value==='TC'?206:(irSessions[1].start??1);newId=oldId}
	async function changeAddress(){const from=Number(oldId),to=Number(newId);if(!Number.isInteger(from)||!Number.isInteger(to)||from<1||from>247||to<1||to>247||from===to){error='Old and new module IDs must be different whole numbers from 1 to 247.';return}if(!confirm(`Change ${moduleType} module address ${from} → ${to} on ${portLabel(bridgeId)}? This changes the physical module only. BMS polling configuration will not change.`))return;await run(async()=>{address=await startAddressChangeTask(bridgeId,moduleType,from,to)},'Address change started; wait for verified result below. BMS polling configuration remains unchanged.')}
	const portLabel=(id:string)=>`PORT${Number(id.replace('modbus',''))+1}`;
	const ids=(v?:number[])=>v?.length?v.join(', '):'—';
</script>
<input bind:this={fileInput} type="file" accept=".csv" hidden onchange={importFile}/><section class="page" data-idle-return-blocked={busy}><div class="head"><h2><Wrench size={23}/>Maintenance</h2><p>System maintenance actions from the BMS source.</p></div><div class="tabs">{#each tabs as item}<button class:active={tab===item[0]} onclick={()=>tab=item[0]}>{item[1]}</button>{/each}</div>{#if notice}<div class="notice">{notice}</div>{/if}{#if error}<div class="error">{error}</div>{/if}
	{#if tab==='system'}<div class="cards">{#if idleReturn && onIdleReturnSaved}<IdleReturnSettingsCard settings={idleReturn} onSaved={onIdleReturnSaved} />{/if}<Card icon={Settings2} title="Import / Export Configuration" text="Import an existing configuration or export the current configuration for backup."><button class="primary" onclick={()=>fileInput?.click()}><Upload size={16}/>Import Config</button><button class="secondary" onclick={exportConfig}><Download size={16}/>Export Config</button></Card><Card icon={RefreshCw} title="Reset Configuration" text="Reset all settings to factory defaults, including battery string configurations and data."><button class="danger" onclick={reset}>Reset to Default</button></Card>{#if isAdmin}<Card icon={RefreshCw} title="Restart kiosk browser" text="Reopen the browser on the device to recover the on-screen keyboard. Backend services and the database keep running."><button class="primary" type="button" disabled={busy || restartingKiosk} onclick={showRestartConfirmation}><RefreshCw size={16}/>{restartingKiosk ? 'Restarting…' : 'Restart kiosk browser'}</button></Card>{/if}<Card icon={Power} title="Reboot Device" text="Send the system reboot command to the BMS appliance."><button class="primary" onclick={reboot}><Power size={16}/>Reboot</button></Card></div>
	{:else if tab==='data'}<ExportRetentionPanel /><HistoryRetentionPanel />
	{:else if tab==='wifi'}<section class="panel"><PanelHead icon={Wifi} title="WiFi Configuration" text="Scan available networks and connect the appliance."/><div class="body"><div class="toolbar"><button class="primary" disabled={busy} onclick={scan}><Search size={16}/>Scan WiFi Networks</button>{#if wifi?.connected}<span>Connected · {wifi.ip??'IP unavailable'}</span>{/if}</div><div class="table"><table><thead><tr><th>Network name</th><th>Signal</th><th>Security</th><th></th></tr></thead><tbody>{#if networks.length}{#each networks as n}<tr><td><strong>{n.ssid}</strong>{#if n.inUse}<small>Connected</small>{/if}</td><td>{n.signal}%</td><td>{n.security||'Open'}</td><td><button class="secondary" disabled={n.inUse} onclick={()=>n.known||!n.security?connect(n):passwordNetwork=n}>{n.inUse?'Connected':'Connect'}</button></td></tr>{/each}{:else}<tr><td colspan="4" class="empty">No WiFi networks found. Run a scan to search.</td></tr>{/if}</tbody></table></div></div></section>
	{:else if tab==='ir' && hasBmsSession() && !irSettingsReady}<p>Loading IR settings…</p>
	{:else if tab==='ir'}<section class="panel"><PanelHead icon={Search} title="IR Test Tasks" text="Activate IR modules or scan for missing TA modules."/><div class="body">
		<div class="toolbar" aria-label="IR sessions">
			{#each irSessionIds as id}
				<button type="button" class={irSessionId === id ? 'primary' : 'secondary'} aria-pressed={irSessionId === id} onclick={() => { irSessionId = id; error = ''; }}>
					Session {id}{irSessions[id].status?.running && irSessions[id].status?.type?.startsWith('ir-') ? ` · ${irSessions[id].stopPending ? 'stopping' : irSessions[id].status?.state}` : ''}
				</button>
			{/each}
		</div>
		<div class="form-grid"><label>Serial port<select bind:value={irForm.bridgeId} disabled={irForm.status?.running || busy}><option value="" disabled>Select a serial port</option>{#if irForm.bridgeId && !selectedIrPort}<option value={irForm.bridgeId} disabled>{portLabel(irForm.bridgeId)} · Unavailable</option>{/if}{#each ports as port}<option value={port.id} disabled={portBusy(port)}>{portLabel(port.id)}{portBusy(port) ? ' · In use' : ''}</option>{/each}</select></label><label>Start ID<input type="number" min="1" max="247" bind:value={irForm.start}/></label><label>End ID<input type="number" min="1" max="247" bind:value={irForm.end}/></label><label>Scan loops<input type="number" min="1" max="10" step="1" bind:value={irForm.loops}/></label><label>Response timeout (ms)<input type="number" min="10" max="10000" step="1" bind:value={irForm.timeout}/></label><label>Extra rest after each read (ms)<input type="number" min="0" max="20000" step="1" bind:value={irForm.rest}/></label></div><Status title={ir?.bridgeId ? `IR task on ${portLabel(ir.bridgeId)}` : `IR session ${irSessionId}`} state={irState} task={ir?.type} errorText={ir?.error}/>{#if irState === 'stopping'}<p class="scan-progress">Waiting for the current serial request to finish and polling to resume.</p>{/if}<div class="result-grid"><Result label="Activated IR" value={ids(ir?.activatedIds)}/><Result label="Not Activated IR" value={ids(ir?.notActivatedIds)}/><Result label="Active TA" value={ids(ir?.activeIds)}/><Result label={ir?.type==='ir-scan'?'Missing TA (all loops)':'Missing TA'} value={ids(ir?.missingIds)}/>{#if ir?.type==='ir-scan'}<Result label="Intermittent TA" value={ids(ir?.intermittentIds)}/>{/if}</div>{#if ir?.type==='ir-scan'}<p class="scan-progress">Loop {ir.currentLoop??0} / {ir.scanLoops??irForm.loops}. Missing TA means no successful read in any completed loop.</p>{#each ir.scanResults??[] as result}<div class="scan-loop"><strong>Loop {result.loop}</strong><span>Responded: {ids(result.activeIds)}</span><span>Failed: {ids(result.missingIds)}</span></div>{/each}{/if}<Log value={ir?.output}/></div><footer><button class="primary" disabled={!irStatusesReady || !selectedIrPort || busy || irForm.status?.running || selectedIrPortBusy} onclick={()=>startIr('activate')}>Activate IR</button><button class="secondary" disabled={!irStatusesReady || !selectedIrPort || busy || irForm.status?.running || selectedIrPortBusy} onclick={()=>startIr('scan')}>Scan Missing TA</button><button class="danger" disabled={!ir?.running || irState === 'stopping' || busy} onclick={stopIr}><Square size={15}/>Stop</button></footer></section>
	{:else if tab==='tc' && hasBmsSession() && !tcSettingsReady}<p>Loading TC settings…</p>
	{:else if tab==='tc'}<section class="panel"><PanelHead icon={Settings2} title="Calibrate TC" text="Read TC current samples and configure the transformer range on module 206."/><div class="body"><div class="form-grid"><label>Serial port<select bind:value={tcBridgeId} disabled={busy}><option value="" disabled>Select a serial port</option>{#if tcBridgeId && !selectedTcPort}<option value={tcBridgeId} disabled>{portLabel(tcBridgeId)} · Unavailable</option>{/if}{#each ports as port}<option value={port.id}>{portLabel(port.id)}</option>{/each}</select></label><label>Transformer Range (A)<input type="number" min="0" max="6553.5" step="0.1" bind:value={tcRange}/></label><label>Module ID<input value="206" disabled/></label></div><Status title="TC task status" state={tcResult?.state??'idle'} task={tcResult?.type} errorText={tcResult?.error}/><div class="result-grid"><Result label="Transformer Range" value={rangeAmps==null?'—':`${rangeAmps.toFixed(1)} A`}/><Result label="Latest Current" value={tcResult?.latestCurrentAmps===null||tcResult?.latestCurrentAmps===undefined?'—':`${tcResult.latestCurrentAmps.toFixed(1)} A`}/><Result label="Current Samples" value={`${tcResult?.successfulCurrentSamples??0} / 20`}/></div><Log value={tcResult?.output}/></div><footer><button class="secondary" disabled={!selectedTcPort||busy} onclick={()=>startTc('read-range')}>Read Range</button><button class="secondary" disabled={!selectedTcPort||busy} onclick={()=>startTc('write-range')}>Write Range</button><button class="primary" disabled={!selectedTcPort||busy} onclick={()=>startTc('read-current')}>Read Current 20s</button><button class="danger" disabled={!tc?.running} onclick={stopTask}>Stop</button></footer></section>
	{:else if tab==='address'}<section class="panel"><PanelHead icon={Settings2} title="Change TA / TC module address" text="Change a physical Modbus RTU module ID on the selected serial port."/><div class="body"><p class="address-warning">This changes the module only. BMS polling configuration is not updated. A module changed away from its configured ID may disappear from monitoring until polling is configured to match or its original ID is restored. TC polling currently uses ID 206.</p><div class="form-grid"><label>Serial port<select bind:value={bridgeId}>{#each ports as port}<option value={port.id}>{portLabel(port.id)}</option>{/each}</select></label><label>Module type<select value={moduleType} onchange={e=>selectModuleType(e.currentTarget.value as 'TA'|'TC')}><option value="TA">TA cell module</option><option value="TC">TC string module</option></select></label><label>Current module ID<input type="number" min="1" max="247" bind:value={oldId}/></label><label>New module ID<input type="number" min="1" max="247" bind:value={newId}/></label></div><Status title="Address change status" state={address?.state??'idle'} task={address?.type} errorText={address?.error}/><div class="result-grid"><Result label="Phase" value={address?.phase??'—'}/><Result label="Verification" value={address?.verification??'—'}/><Result label="Old → New" value={address?.oldId&&address?.newId?`${address.oldId} → ${address.newId}`:'—'}/><Result label="Serial bridge" value={address?.bridgeId??'—'}/></div><Log value={address?.output}/></div><footer><button class="primary" disabled={!bridgeId||busy||address?.running} onclick={changeAddress}>Change module address</button><button class="danger" disabled={!address?.running} onclick={stopTask}><Square size={15}/>Stop</button></footer></section>
	{/if}</section>
{#if passwordNetwork}<div class="backdrop" onclick={()=>passwordNetwork=null}><dialog open onclick={e=>e.stopPropagation()}><h3>Connect to {passwordNetwork.ssid}</h3><label>Password<input type="password" bind:value={wifiPassword}/></label><footer><button class="secondary" onclick={()=>passwordNetwork=null}>Cancel</button><button class="primary" onclick={()=>connect(passwordNetwork!,wifiPassword)}>Connect</button></footer></dialog></div>{/if}
{#if isAdmin}
    <dialog class="restart-dialog" bind:this={restartDialog} aria-labelledby="restart-kiosk-title" aria-describedby="restart-kiosk-description" oncancel={event => { if (restartingKiosk) event.preventDefault(); }}>
        <h3 id="restart-kiosk-title">Restart kiosk browser?</h3>
        <p id="restart-kiosk-description">The browser on the device will close and reopen. Backend services and the database will keep running. Unsaved changes in the kiosk browser may be lost.</p>
        {#if restartError}<p class="error" role="alert">{restartError}</p>{/if}
        <footer><button class="secondary" type="button" disabled={restartingKiosk} onclick={() => restartDialog?.close()}>Cancel</button><button class="primary" type="button" disabled={restartingKiosk} onclick={restartKiosk}>{restartingKiosk ? 'Restarting…' : 'Restart browser'}</button></footer>
    </dialog>
{/if}

<style>
	.scan-progress{margin:14px 0 8px;color:#536078;font-size:13px}
	.scan-loop{display:grid;overflow-wrap:anywhere;gap:4px;padding:9px 11px;margin-top:6px;border:1px solid #e5eaf2;border-radius:7px;font-size:12px;color:#536078}
	.scan-loop strong{color:#31415c}
	.address-warning{margin:0 0 16px;padding:11px 13px;border:1px solid #f1d5a8;border-radius:8px;color:#825a16;background:#fff9ed;font-size:13px;line-height:1.5}
	.head h2{display:flex;align-items:center;gap:9px;margin:0;color:#172b4d;font-size:24px;font-weight:500}.head p{margin:7px 0 17px;color:#718096;font-size:16px}.tabs{display:flex;flex-wrap:wrap;gap:4px;margin-bottom:15px;border-bottom:1px solid #e1e7f0}.tabs button{height:40px;padding:0 13px;border:0;border-bottom:2px solid transparent;white-space:nowrap;color:#66748a;background:transparent;font:inherit;cursor:pointer}.tabs button.active{border-color:#2454b6;color:#1749ad}.cards{display:grid;grid-template-columns:repeat(3,1fr);gap:14px}.card,.panel{border:1px solid #e1e7f0;border-radius:11px;background:#fff}.card{padding:18px}.card>svg{color:#315db7}.card h3{margin:11px 0 6px;color:#31415c;font-size:16px;font-weight:500}.card p{min-height:54px;margin:0;color:#7d899b;font-size:13px;line-height:1.5}.card>div{display:flex;flex-wrap:wrap;gap:7px;margin-top:14px}.panel{overflow:hidden}.panel>header{display:flex;align-items:center;gap:11px;padding:16px 18px;border-bottom:1px solid #edf0f4}.panel>header>span{display:grid;width:34px;height:34px;place-items:center;border-radius:8px;color:#2855b4;background:#eaf0ff}.panel h3{margin:0;color:#31415c;font-size:16px;font-weight:500}.panel header p{margin:4px 0 0;color:#8792a4;font-size:12px}.body{padding:18px}.toolbar{display:flex;align-items:center;justify-content:space-between;margin-bottom:15px}.toolbar span{color:#28784e;font-size:13px}.primary,.secondary,.danger{display:inline-flex;align-items:center;justify-content:center;gap:7px;min-height:37px;padding:0 12px;border-radius:7px;font:inherit;cursor:pointer}.primary{border:0;color:#fff;background:#1749ad}.secondary{border:1px solid #d7dfeb;color:#40516f;background:#fff}.danger{border:1px solid #f1d4d1;color:#c33127;background:#fff7f6}.table{overflow-x:auto}.table table{width:100%;min-width:620px;border-collapse:collapse}th,td{padding:12px 14px;border-bottom:1px solid #edf1f6;color:#56657c;font-size:13px;text-align:left}th{color:#7b879a;background:#f8faff;font-size:11px;font-weight:500;text-transform:uppercase}td strong,td small{display:block}td small{color:#2e8a59}.empty{height:130px;text-align:center}.form-grid{display:grid;grid-template-columns:repeat(4,minmax(0,1fr));gap:13px}.form-grid label,dialog label{display:grid;min-width:0;gap:6px;color:#536078;font-size:13px}input,select{width:100%;height:39px;padding:0 10px;border:1px solid #d7dfeb;border-radius:7px;color:#273853;background:#fff;font:inherit}.status{display:flex;align-items:center;gap:10px;margin-top:15px;padding:12px;border-radius:8px;background:#f6f8fc}.status strong{color:#31415c;font-size:13px}.status span{color:#617089}.status em{margin-left:auto;color:#c33127;font-size:12px}.result-grid{display:grid;grid-template-columns:repeat(4,minmax(0,1fr));gap:9px;margin-top:12px}.result-grid>div{padding:11px;border-radius:8px;background:#f7f9fc}.result-grid span,.result-grid strong{display:block}.result-grid span{color:#8792a4;font-size:11px}.result-grid strong{margin-top:5px;color:#31415c;font-size:13px;font-weight:500}.log{margin-top:12px}.log>strong{color:#536078;font-size:12px}.log pre{max-height:130px;margin:6px 0 0;padding:10px;overflow:auto;border-radius:7px;color:#d9e3f8;background:#17233a;font:12px/1.5 monospace}.panel>footer{display:flex;justify-content:flex-end;flex-wrap:wrap;gap:7px;padding:11px 18px;border-top:1px solid #edf0f4}.gpio-grid article{display:grid;gap:12px;padding:15px;border:1px solid #e5eaf2;border-radius:9px}.gpio-title{display:flex;justify-content:space-between}.gpio-title strong,.gpio-title span{display:block}.gpio-title span{margin-top:3px;color:#8792a4;font-size:11px}.gpio-title em{color:#28784e;font-size:12px;font-style:normal}.mini{display:grid;grid-template-columns:repeat(3,1fr);gap:6px}.mini>span{padding:7px;border-radius:6px;color:#8792a4;background:#f7f9fc;font-size:10px}.mini strong{display:block;margin-top:3px;color:#31415c}.notice,.error{margin-bottom:13px;padding:10px 12px;border-radius:8px;font-size:13px}.notice{color:#28784e;background:#f2fbf5;border:1px solid #cae7d5}.error{color:#b42318;background:#fff1f0;border:1px solid #f3cac6}.backdrop{position:fixed;inset:0;z-index:30;display:grid;place-items:center;background:rgba(24,35,58,.25)}dialog{position:relative;width:min(420px,calc(100% - 30px));margin:0;padding:18px;border:1px solid #e1e7f0;border-radius:11px;background:#fff}dialog h3{margin:0 0 15px;color:#31415c;font-weight:500}dialog footer{display:flex;justify-content:flex-end;gap:7px;margin-top:15px}button:disabled{opacity:.5}@media(max-width:1000px){.cards{grid-template-columns:repeat(2,minmax(0,1fr))}.form-grid,.result-grid{grid-template-columns:repeat(2,minmax(0,1fr))}}@media(max-width:650px){.cards,.gpio-grid,.form-grid,.result-grid{grid-template-columns:1fr}.toolbar{align-items:flex-start;flex-direction:column;gap:10px}}
.restart-dialog{margin:auto;max-height:calc(100vh - 32px);overflow:auto}.restart-dialog::backdrop{background:rgba(24,35,58,.35)}.restart-dialog p{color:#617089;line-height:1.5}.restart-dialog button{min-height:40px}
</style>
