<script lang="ts">
	import { Cable, Check, Pencil, Plus, Trash2, X } from '@lucide/svelte';
	import { onMount } from 'svelte';
	import FlatSelect from '$lib/components/FlatSelect.svelte';
	import type { DeviceConfig } from '$lib/device-config';
	import { currentAppUser } from '$lib/services/app-auth';
	import { createBmsTcpBridge, deleteBmsTcpBridge, getBmsJournalLimits, getBmsJournalRequestTrace, hasBmsSession, listBmsSerialPorts, listBmsTcpBridges, updateAllBmsBatchTiming, updateBmsJournalLimits, updateBmsJournalRequestTrace, updateBmsSerialPort, updateBmsTcpBridge, type BmsBatchLogMode, type BmsJournalLimits } from '$lib/services/bms-api';
	import { createSerialPort, deleteFelixComponent, getEdgeConfig, getFelixPids, updateFelixComponent } from '$lib/services/rts-api';
	import {
		BMS_BAUD_RATES, BMS_PARITIES, BMS_STOP_BITS, DATA_BITS,
		RTS_BAUD_RATES, RTS_PARITIES, RTS_STOP_BITS,
		buildBmsSerialUpdateParams, buildRtsSerialCreatePayload, buildRtsTcpCreatePayload,
		type BmsSerialForm, type ProductProfile, type RtsSerialForm, type RtsTcpForm
	} from '$lib/contracts/connectivity';

	let { config }: { config: DeviceConfig | null } = $props();
	let configuredProduct = $derived(config?.device.product ?? 'unified');
	let selectedProfile = $state<ProductProfile>('rts');
	let profile = $derived<ProductProfile>(configuredProduct === 'bms' ? 'bms' : configuredProduct === 'rts' ? 'rts' : selectedProfile);
	let tab = $state<'serial' | 'tcp'>('serial');
	let dialogOpen = $state(false);
	let error = $state('');
	let notice = $state('');
	let rtsPorts = $state<Array<RtsSerialForm & { componentId:string; pid?:string; displayName:string; portName:string }>>([]);
	let tcpBridges = $state<Array<RtsTcpForm & { componentId:string; pid?:string }>>([]);
	let bmsPorts = $state<Array<BmsSerialForm & { id:string; alias:string; port:string; batchAcquisition:boolean; responseTimeoutMs:number; moduleRestMs:number; batchLogMode:BmsBatchLogMode }>>([]);
	let rtsSerial = $state<RtsSerialForm>({ template:'', baudRate:'9600', databits:'8', stopbits:'ONE', parity:'NONE' });
	let bmsSerial = $state<BmsSerialForm>({ baudRate:'9600', dataBits:'8', stopBits:'1', parity:'PARITY_NONE' });
	let bmsResponseTimeoutMs = $state(100);
	let bmsModuleRestMs = $state(0);
	let batchResponseTimeoutMs = $state(100);
	let batchModuleRestMs = $state(0);
	let batchLogMode = $state<BmsBatchLogMode>('SUMMARY_AND_FAILURES');
	let batchSaving = $state(false);
	let batchSettingsInitialized = $state(false);
	let batchSettingsDiffer = $derived(bmsPorts.filter((port) => port.batchAcquisition).some((port) => port.responseTimeoutMs !== batchResponseTimeoutMs || port.moduleRestMs !== batchModuleRestMs || port.batchLogMode !== batchLogMode));
	let journalLimits = $state<BmsJournalLimits>({ maximumUseMiB:128, keepFreeMiB:1024, maximumFileSizeMiB:16, maximumFiles:8, retentionDays:7, rateLimitIntervalSeconds:30, rateLimitBurst:5000 });
	let journalSaving = $state(false);
	let journalLoading = $state(false);
	let journalLoaded = $state(false);
	let journalError = $state('');
	let isBmsAdmin = $state(false);
	let requestTraceEnabled = $state<boolean | null>(null);
	let requestTraceBusy = $state(false);
	let requestTraceError = $state('');
	let tcp = $state<RtsTcpForm>({ displayName:'', ip:'', port:502 });
	let editingBmsId = $state<string | null>(null);
	let editingBmsTcpId = $state<string | null>(null);
	let editingBmsAlias = $state('');
	let editingRtsId = $state<string | null>(null);
	let editingRtsPid = $state<string | null>(null);
	let saving = $state(false);
	let templates = $derived(config?.rts?.serialPortTemplates ?? []);
	let showProfileSwitch = $derived(configuredProduct === 'unified');
	let showTcp = $derived(config?.connectivity.tcp ?? true);

	onMount(() => {
		if (configuredProduct === 'bms') {
			if (hasBmsSession()) initializeBmsSettings();
			else error = 'Your session has expired. Please sign in again.';
			return;
		}
		void loadRtsPorts();
		if (configuredProduct === 'unified' && hasBmsSession()) initializeBmsSettings();
	});
	function initializeBmsSettings() {
		void loadBmsPorts();
		void loadJournalLimits();
		isBmsAdmin = currentAppUser()?.roles?.includes('PLATFORM_ADMIN') === true;
		if (isBmsAdmin) void loadRequestTrace();
	}
	async function loadRequestTrace() {
		requestTraceBusy = true;
		requestTraceError = '';
		try {
			requestTraceEnabled = (await getBmsJournalRequestTrace()).enabled;
		} catch (cause) {
			requestTraceError = cause instanceof Error ? cause.message : 'Unable to read request logging status.';
		} finally {
			requestTraceBusy = false;
		}
	}
	async function toggleRequestTrace() {
		if (requestTraceBusy || requestTraceEnabled === null) return;
		requestTraceBusy = true;
		requestTraceError = '';
		try {
			requestTraceEnabled = (await updateBmsJournalRequestTrace(!requestTraceEnabled)).enabled;
		} catch (cause) {
			requestTraceEnabled = null;
			requestTraceError = cause instanceof Error ? cause.message : 'Unable to update request logging.';
		} finally {
			requestTraceBusy = false;
		}
	}
	async function loadRtsPorts(){try{const [edge,pids]=await Promise.all([getEdgeConfig(),getFelixPids()]);const pidFor=(id:string,factoryId:string,alias:string)=>pids.find((pid)=>pid.fpid===factoryId&&(pid.nameHint?.includes(`[${id}]`)||pid.nameHint?.includes(`[${alias}]`)))?.id;rtsPorts=Object.entries(edge.components).filter(([,component])=>component.factoryId==='Bridge.Modbus.Serial').map(([id,component])=>{const p=component.properties??{};const template=templates.find((item)=>item.key===id);return{componentId:id,pid:pidFor(id,'Bridge.Modbus.Serial',String(p.alias??id)),displayName:template?.displayName??String(p.alias??id),portName:String(p.portName??template?.portName??''),template:id,baudRate:String(p.baudRate??9600),databits:String(p.databits??8),stopbits:String(p.stopbits??'ONE'),parity:String(p.parity??'NONE')}});tcpBridges=Object.entries(edge.components).filter(([,component])=>component.factoryId==='Bridge.Modbus.Tcp').map(([id,component])=>{const p=component.properties??{};return{componentId:id,pid:pidFor(id,'Bridge.Modbus.Tcp',String(p.alias??id)),displayName:String(p.alias??id),ip:String(p.ip??''),port:Number(p.port??502)}});error='';}catch(cause){error=cause instanceof Error?cause.message:'Unable to load RTS Modbus bridges.';}}
	async function loadJournalLimits() {
		journalLoading = true;
		journalError = '';
		try {
			journalLimits = await getBmsJournalLimits();
			journalLoaded = true;
		} catch (cause) {
			journalLoaded = false;
			journalError = cause instanceof Error ? cause.message : 'Unable to load backend journal limits.';
		} finally {
			journalLoading = false;
		}
	}
	async function loadBmsPorts(){ try { const [ports,tcp]=await Promise.all([listBmsSerialPorts(),listBmsTcpBridges()]); bmsPorts=ports.map((port)=>({id:port.id,alias:port.alias,port:port.port,baudRate:String(port.baudRate),dataBits:String(port.dataBits),stopBits:String(port.stopBits),parity:port.parity,batchAcquisition:port.batchAcquisition,responseTimeoutMs:port.responseTimeoutMs,moduleRestMs:port.moduleRestMs,batchLogMode:port.batchLogMode})); tcpBridges=tcp.map((bridge)=>({componentId:bridge.id,displayName:bridge.alias,ip:bridge.ip,port:bridge.port})); if (!batchSettingsInitialized) { const first = bmsPorts.find((port) => port.batchAcquisition); if (first) { batchResponseTimeoutMs = first.responseTimeoutMs; batchModuleRestMs = first.moduleRestMs; batchLogMode = first.batchLogMode; batchSettingsInitialized = true; } } error=''; } catch(cause){ error=cause instanceof Error?cause.message:'Unable to load BMS configuration.'; } }
	async function applyBatchTiming() {
		error = ''; notice = '';
		if (!Number.isInteger(batchResponseTimeoutMs) || batchResponseTimeoutMs < 10 || batchResponseTimeoutMs > 10000) { error = 'Response timeout must be between 10 and 10000 ms.'; return; }
		if (!Number.isInteger(batchModuleRestMs) || batchModuleRestMs < 0 || batchModuleRestMs > 20000) { error = 'Module rest must be between 0 and 20000 ms.'; return; }
		batchSaving = true;
		try {
			await updateAllBmsBatchTiming(batchResponseTimeoutMs, batchModuleRestMs, batchLogMode);
			await loadBmsPorts();
			notice = 'Batch timing and log detail applied to PORT1, PORT2 and PORT3.';
		} catch (cause) {
			error = cause instanceof Error ? cause.message : 'Unable to update batch timing.';
		} finally {
			batchSaving = false;
		}
	}
	async function applyJournalLimits() {
		error = ''; notice = '';
		if (!journalLoaded) { journalError = 'Load the current backend journal limits before applying changes.'; return; }
		const ranges: Array<[keyof BmsJournalLimits,number,number]> = [['maximumUseMiB',32,2048],['keepFreeMiB',128,8192],['maximumFileSizeMiB',4,256],['maximumFiles',2,64],['retentionDays',1,90],['rateLimitIntervalSeconds',1,300],['rateLimitBurst',100,100000]];
		for (const [key,minimum,maximum] of ranges) { if (!Number.isInteger(journalLimits[key]) || journalLimits[key] < minimum || journalLimits[key] > maximum) { error = `${key} must be between ${minimum} and ${maximum}.`; return; } }
		if (journalLimits.maximumFileSizeMiB > journalLimits.maximumUseMiB) { error = 'Maximum file size must not exceed maximum use.'; return; }
		journalSaving = true;
		try { journalLimits = await updateBmsJournalLimits(journalLimits); notice = 'Backend journal limits applied.'; }
		catch (cause) { error = cause instanceof Error ? cause.message : 'Unable to update backend journal limits.'; }
		finally { journalSaving = false; }
	}

	function openCreate() {
		error = ''; notice = ''; editingBmsId = null; editingBmsTcpId=null; editingRtsId=null; editingRtsPid=null;
		if (profile === 'rts' && tab === 'serial') rtsSerial = { template:'', baudRate:'9600', databits:'8', stopbits:'ONE', parity:'NONE' };
		if (profile === 'rts' && tab === 'tcp') tcp = { displayName:'', ip:'', port:502 };
		if (profile === 'bms' && tab === 'tcp') tcp = { displayName:'', ip:'', port:502 };
		dialogOpen = true;
	}
	function close() { dialogOpen = false; error = ''; }
	function nextModbusId() {
		const ids = [...rtsPorts.map((item) => item.componentId), ...bmsPorts.map((item) => item.id), ...tcpBridges.map((item) => item.componentId)];
		let index = 0; while (ids.includes(`modbus${index}`)) index += 1;
		return `modbus${index}`;
	}
	async function save() {
		if (saving) return;
		error = '';
		if (profile === 'rts' && tab === 'serial') {
			const template = templates.find((item) => item.key === rtsSerial.template);
			if (!template) { error = 'Select a port template.'; return; }
			if (!editingRtsId && rtsPorts.length >= 3) { error = 'Maximum 3 serial ports allowed.'; return; }
			saving=true;try{if(editingRtsId){if(!editingRtsPid)throw new Error(`Could not find Felix PID for ${editingRtsId}.`);await updateFelixComponent(editingRtsPid,{apply:'true',alias:editingRtsId,enabled:'true',portName:template.portName??'',baudRate:rtsSerial.baudRate,databits:rtsSerial.databits,stopbits:rtsSerial.stopbits,parity:rtsSerial.parity,propertylist:'alias,enabled,portName,baudRate,databits,stopbits,parity'});}else await createSerialPort('Bridge.Modbus.Serial',buildRtsSerialCreatePayload(rtsSerial,template));await loadRtsPorts();notice='RTS serial port saved successfully.';}catch(cause){error=cause instanceof Error?cause.message:'Unable to save RTS serial port.';return;}finally{saving=false;}
		} else if (profile === 'rts') {
			if (!tcp.displayName.trim()) { error = 'Enter a display name.'; return; }
			if (!/^(?:[0-9]{1,3}\.){3}[0-9]{1,3}$/.test(tcp.ip)) { error = 'Enter a valid IPv4 address.'; return; }
			if (tcp.port < 1 || tcp.port > 65535) { error = 'Port must be between 1 and 65535.'; return; }
			const componentId = editingRtsId??nextModbusId();saving=true;try{if(editingRtsId){if(!editingRtsPid)throw new Error(`Could not find Felix PID for ${editingRtsId}.`);await updateFelixComponent(editingRtsPid,{apply:'true',alias:tcp.displayName,enabled:'true',ip:tcp.ip,port:tcp.port,propertylist:'alias,enabled,ip,port'});}else await createSerialPort('Bridge.Modbus.Tcp',buildRtsTcpCreatePayload(tcp,componentId));await loadRtsPorts();notice='RTS TCP bridge saved successfully.';}catch(cause){error=cause instanceof Error?cause.message:'Unable to save RTS TCP bridge.';return;}finally{saving=false;}
		} else if (profile === 'bms' && tab === 'tcp') {
			if (!tcp.displayName.trim()) { error = 'Enter a display name.'; return; }
			if (!tcp.ip.trim()) { error = 'Enter a host or IP address.'; return; }
			if (tcp.port < 1 || tcp.port > 65535) { error = 'Port must be between 1 and 65535.'; return; }
			const bridge={id:editingBmsTcpId??nextModbusId(),alias:tcp.displayName.trim(),enabled:true,ip:tcp.ip.trim(),port:Number(tcp.port)};
			saving=true;
			try {
				if(editingBmsTcpId) await updateBmsTcpBridge(bridge); else await createBmsTcpBridge(bridge);
				await loadBmsPorts();
				notice=`BMS TCP bridge ${editingBmsTcpId?'updated':'created'} successfully.`;
			} catch(cause){ error=cause instanceof Error?cause.message:'Unable to save the BMS TCP bridge.'; return; } finally { saving=false; }
		} else if (editingBmsId) {
			const current = bmsPorts.find((item) => item.id === editingBmsId);
			if (!current) { error='Serial bridge is no longer available.'; return; }
			if (current.batchAcquisition && (!Number.isInteger(bmsResponseTimeoutMs) || bmsResponseTimeoutMs < 10 || bmsResponseTimeoutMs > 10000)) { error='Response timeout must be between 10 and 10000 ms.'; return; }
			if (current.batchAcquisition && (!Number.isInteger(bmsModuleRestMs) || bmsModuleRestMs < 0 || bmsModuleRestMs > 20000)) { error='Module rest must be between 0 and 20000 ms.'; return; }
			buildBmsSerialUpdateParams(current.id, editingBmsAlias, bmsSerial);
			saving=true;
			try {
				if(hasBmsSession()) await updateBmsSerialPort({id:current.id,alias:editingBmsAlias.trim()||current.id,port:current.port,channel:current.id,baudRate:Number(bmsSerial.baudRate),dataBits:Number(bmsSerial.dataBits),stopBits:Number(bmsSerial.stopBits),parity:bmsSerial.parity,batchAcquisition:current.batchAcquisition,responseTimeoutMs:bmsResponseTimeoutMs,moduleRestMs:bmsModuleRestMs,batchLogMode:current.batchLogMode});
				else bmsPorts=bmsPorts.map((item)=>item.id===editingBmsId?{...item,...bmsSerial,alias:editingBmsAlias.trim()||item.id}:item);
				if(hasBmsSession()) await loadBmsPorts();
				notice='BMS serial bridge updated with bms.tools.serial.update.';
			} catch(cause){ error=cause instanceof Error?cause.message:'Unable to update the BMS serial bridge.'; return; } finally { saving=false; }
		}
		close();
	}
	function editBmsSerial(port: (typeof bmsPorts)[number]) {
		editingBmsId=port.id; editingBmsAlias=port.alias;
		bmsSerial={ baudRate:port.baudRate,dataBits:port.dataBits,stopBits:port.stopBits,parity:port.parity };
		bmsResponseTimeoutMs=port.responseTimeoutMs; bmsModuleRestMs=port.moduleRestMs;
		dialogOpen=true; error='';
	}
	function editRtsSerial(port:(typeof rtsPorts)[number]){editingRtsId=port.componentId;editingRtsPid=port.pid??null;rtsSerial={template:port.template,baudRate:port.baudRate,databits:port.databits,stopbits:port.stopbits,parity:port.parity};tab='serial';dialogOpen=true;error='';}
	function editRtsTcp(bridge:(typeof tcpBridges)[number]){editingRtsId=bridge.componentId;editingRtsPid=bridge.pid??null;tcp={displayName:bridge.displayName,ip:bridge.ip,port:bridge.port};tab='tcp';dialogOpen=true;error='';}
	function editBmsTcp(bridge:(typeof tcpBridges)[number]){editingBmsTcpId=bridge.componentId;tcp={displayName:bridge.displayName,ip:bridge.ip,port:bridge.port};tab='tcp';dialogOpen=true;error='';}
	async function removeRts(componentId:string,pid?:string){if(!confirm(`Delete ${componentId}?`))return;try{if(!pid)throw new Error(`Could not find Felix PID for ${componentId}.`);await deleteFelixComponent(pid);await loadRtsPorts();notice=`${componentId} deleted.`;}catch(cause){error=cause instanceof Error?cause.message:'Unable to delete RTS bridge.';}}
	async function removeBmsTcp(componentId:string){if(!confirm(`Delete ${componentId}?`))return;try{await deleteBmsTcpBridge(componentId);await loadBmsPorts();notice=`${componentId} deleted.`;}catch(cause){error=cause instanceof Error?cause.message:'Unable to delete BMS TCP bridge.';}}
	function selectProfile(value: ProductProfile) { selectedProfile = value; tab = 'serial'; notice = ''; }
</script>

<section class="page">
	<div class="page-head">
		<div>
			<h2>Serial & TCP</h2>
			<p>{profile === 'bms' ? 'Configure the Modbus bridges that battery strings can select.' : 'Configure the Modbus connections used by this device.'}</p>
		</div>
		{#if profile === 'rts' || (profile === 'bms' && tab === 'tcp')}<button class="primary" type="button" onclick={openCreate}><Plus size={17} /> Add {tab === 'serial' ? 'serial port' : 'TCP bridge'}</button>{/if}
	</div>

	{#if showProfileSwitch}<div class="profile-switch" aria-label="Source profile"><button class:active={profile === 'rts'} type="button" onclick={() => selectProfile('rts')}>RTS configuration</button><button class:active={profile === 'bms'} type="button" onclick={() => selectProfile('bms')}>BMS configuration</button></div>{/if}
	<div class="tabs"><button class:active={tab === 'serial'} type="button" onclick={() => tab='serial'}>Serial Port Configuration</button>{#if showTcp}<button class:active={tab === 'tcp'} type="button" onclick={() => tab='tcp'}>TCP Configuration</button>{/if}</div>
	{#if notice}<div class="notice"><Check size={16} />{notice}</div>{/if}
	{#if error && !dialogOpen}<div class="request-error">{error}</div>{/if}
	{#if profile === 'bms' && tab === 'serial' && bmsPorts.some((port) => port.batchAcquisition)}
		<section class="batch-settings" aria-label="Batch reading settings">
			<div class="batch-settings-head"><div><h3>Batch reading settings</h3><p>Each batch read waits at least the response timeout from request start, even when a module replies early or fails. Extra rest starts afterward. Apply the same timing and log detail to PORT1, PORT2 and PORT3.</p>{#if batchSettingsDiffer}<p>The current port settings differ from these values. Applying will make them the same.</p>{/if}</div><button class="primary" type="button" disabled={batchSaving} onclick={applyBatchTiming}>{batchSaving ? 'Applying…' : 'Apply to all ports'}</button></div>
			<div class="batch-settings-grid"><label>Response timeout (ms)<input type="number" min="10" max="10000" step="1" bind:value={batchResponseTimeoutMs}/></label><label>Extra rest after each read (ms)<input type="number" min="0" max="20000" step="1" bind:value={batchModuleRestMs}/></label><label>Batch log detail<FlatSelect bind:value={batchLogMode} options={[{value:'SUMMARY_AND_FAILURES',label:'Batch summary and failed cells'},{value:'ALL_CELL_RESULTS',label:'Every cell result'}]} /></label></div>
		</section>
	{/if}
	{#if profile === 'bms' && tab === 'serial'}
		<section class="batch-settings" aria-label="Backend journal limits">
			<div class="batch-settings-head"><div><h3>Backend journal limits</h3><p>Limits only the persistent <strong>maxiems-edge</strong> journal. Saving restarts its journal namespace without restarting the BMS backend.</p>{#if journalError}<p class="inline-error">{journalError}</p>{/if}</div><div class="batch-actions">{#if journalError}<button class="secondary" type="button" disabled={journalLoading} onclick={loadJournalLimits}>{journalLoading ? 'Loading…' : 'Retry'}</button>{/if}<button class="primary" type="button" disabled={journalSaving || journalLoading || !journalLoaded} onclick={applyJournalLimits}>{journalSaving ? 'Applying…' : journalLoading ? 'Loading…' : 'Apply journal limits'}</button></div></div>
			<div class="batch-settings-grid journal-grid"><label>Maximum use (MiB)<input type="number" min="32" max="2048" step="1" bind:value={journalLimits.maximumUseMiB}/></label><label>Keep free (MiB)<input type="number" min="128" max="8192" step="1" bind:value={journalLimits.keepFreeMiB}/></label><label>Maximum file size (MiB)<input type="number" min="4" max="256" step="1" bind:value={journalLimits.maximumFileSizeMiB}/></label><label>Maximum files<input type="number" min="2" max="64" step="1" bind:value={journalLimits.maximumFiles}/></label><label>Retention (days)<input type="number" min="1" max="90" step="1" bind:value={journalLimits.retentionDays}/></label><label>Rate interval (seconds)<input type="number" min="1" max="300" step="1" bind:value={journalLimits.rateLimitIntervalSeconds}/></label><label>Rate burst (messages)<input type="number" min="100" max="100000" step="1" bind:value={journalLimits.rateLimitBurst}/></label></div>
			{#if isBmsAdmin}
				<div class="request-trace batch-settings-head">
					<div>
						<h4>Request logging</h4>
						<p>Log incoming API methods to the backend journal. Turn logging off when diagnosis is complete.</p>
						<p role="status">{requestTraceEnabled === null ? (requestTraceBusy ? 'Checking status…' : 'Status unavailable') : requestTraceEnabled ? 'On' : 'Off'}</p>
						{#if requestTraceError}<p class="inline-error" role="alert">{requestTraceError}</p>{/if}
					</div>
					{#if requestTraceEnabled === null}
						<button class="secondary" type="button" disabled={requestTraceBusy} onclick={loadRequestTrace}>{requestTraceBusy ? 'Loading…' : 'Check status'}</button>
					{:else}
						<button class="secondary" type="button" disabled={requestTraceBusy} onclick={toggleRequestTrace}>{requestTraceBusy ? 'Applying…' : requestTraceEnabled ? 'Turn off request logging' : 'Turn on request logging'}</button>
					{/if}
				</div>
			{/if}
		</section>
	{/if}

	<div class="table-wrap"><table><thead><tr>{#if tab === 'serial'}<th>#</th><th>Display name</th>{#if profile === 'bms'}<th>Device path</th>{/if}<th>Baud rate</th><th>Data bits</th><th>Stop bits</th><th>Parity</th>{#if profile === 'bms'}<th>Response timeout</th>{/if}<th></th>{:else}<th>#</th><th>Component ID</th><th>Display name</th><th>IP address</th><th>Port</th><th></th>{/if}</tr></thead><tbody>
		{#if profile === 'rts' && tab === 'serial' && rtsPorts.length}{#each rtsPorts as port,index}<tr><td>{index+1}</td><td><strong>{port.displayName}</strong><small>{port.portName}</small></td><td>{port.baudRate}</td><td>{port.databits}</td><td>{port.stopbits}</td><td>{port.parity}</td><td class="actions"><button aria-label="Edit" onclick={()=>editRtsSerial(port)}><Pencil size={16}/></button><button class="delete" aria-label="Delete" onclick={()=>removeRts(port.componentId,port.pid)}><Trash2 size={16}/></button></td></tr>{/each}
		{:else if profile === 'rts' && tab === 'tcp' && tcpBridges.length}{#each tcpBridges as bridge,index}<tr><td>{index+1}</td><td>{bridge.componentId}</td><td><strong>{bridge.displayName}</strong></td><td>{bridge.ip}</td><td>{bridge.port}</td><td class="actions"><button aria-label="Edit" onclick={()=>editRtsTcp(bridge)}><Pencil size={16}/></button><button class="delete" aria-label="Delete" onclick={()=>removeRts(bridge.componentId,bridge.pid)}><Trash2 size={16}/></button></td></tr>{/each}
		{:else if profile === 'bms' && tab === 'serial' && bmsPorts.length}{#each bmsPorts as port,index}<tr><td>{index+1}</td><td><strong>{port.alias}</strong><small>{port.id}</small></td><td>{port.port}</td><td>{port.baudRate}</td><td>{port.dataBits}</td><td>{port.stopBits}</td><td>{port.parity}</td><td>{port.batchAcquisition ? `${port.responseTimeoutMs} ms · rest ${port.moduleRestMs} ms` : 'Legacy'}{#if port.batchAcquisition}<small>{port.batchLogMode === 'ALL_CELL_RESULTS' ? 'Every cell result' : 'Summary and failures'}</small>{/if}</td><td class="actions"><button aria-label="Edit" onclick={() => editBmsSerial(port)}><Pencil size={16}/></button></td></tr>{/each}
		{:else if profile === 'bms' && tab === 'tcp' && tcpBridges.length}{#each tcpBridges as bridge,index}<tr><td>{index+1}</td><td>{bridge.componentId}</td><td><strong>{bridge.displayName}</strong></td><td>{bridge.ip}</td><td>{bridge.port}</td><td class="actions"><button aria-label="Edit" onclick={()=>editBmsTcp(bridge)}><Pencil size={16}/></button><button class="delete" aria-label="Delete" onclick={()=>removeBmsTcp(bridge.componentId)}><Trash2 size={16}/></button></td></tr>{/each}
		{:else}<tr><td class="empty" colspan={profile === 'bms' && tab === 'serial' ? 9 : 8}><Cable size={27}/><strong>{tab === 'serial' ? 'No serial ports configured' : 'No TCP bridges configured'}</strong><span>{profile === 'bms' ? (tab === 'serial' ? 'Serial bridges are provisioned by the appliance deployment.' : 'Add a TCP bridge to connect a BMS string over Modbus TCP.') : 'Add the first connection to begin configuration.'}</span></td></tr>{/if}
	</tbody></table></div>
</section>

	{#if dialogOpen}<div class="backdrop" role="presentation" onclick={close}><dialog open onclick={(event)=>event.stopPropagation()}><header><div><h3>{profile === 'bms' ? (tab === 'serial' ? 'Edit BMS serial port' : `${editingBmsTcpId?'Edit':'Add'} BMS TCP bridge`) : tab === 'serial' ? 'Add RTS serial port' : 'Add RTS TCP bridge'}</h3><p>Configure the native OpenEMS Modbus bridge.</p></div><button type="button" onclick={close} aria-label="Close"><X size={19}/></button></header><form onsubmit={(event)=>{event.preventDefault();save();}}><div class="body">
	{#if profile === 'rts' && tab === 'serial'}<div class="grid"><label>Port Template<FlatSelect bind:value={rtsSerial.template} options={templates.map((item)=>({value:item.key,label:`${item.displayName} · ${item.portName??item.key}`}))} placeholder="Select a template" /></label><label>Baud Rate<FlatSelect bind:value={rtsSerial.baudRate} options={RTS_BAUD_RATES}/></label><label>Data Bits<FlatSelect bind:value={rtsSerial.databits} options={DATA_BITS}/></label><label>Stop Bits<FlatSelect bind:value={rtsSerial.stopbits} options={RTS_STOP_BITS}/></label><label>Parity<FlatSelect bind:value={rtsSerial.parity} options={RTS_PARITIES}/></label></div>
		{:else if tab === 'tcp'}<div class="grid"><label>Display Name<input bind:value={tcp.displayName} placeholder="e.g. Factory TCP Gateway"/></label><label>Host / IP Address<input bind:value={tcp.ip} placeholder="192.168.1.100"/></label><label>Port<input type="number" min="1" max="65535" bind:value={tcp.port}/></label></div>
		{:else}<div class="grid"><label>Alias<input bind:value={editingBmsAlias} placeholder="e.g. Serial 1"/></label><label>Baud Rate<FlatSelect bind:value={bmsSerial.baudRate} options={BMS_BAUD_RATES}/></label><label>Data Bits<FlatSelect bind:value={bmsSerial.dataBits} options={DATA_BITS}/></label><label>Stop Bits<FlatSelect bind:value={bmsSerial.stopBits} options={BMS_STOP_BITS}/></label><label>Parity<FlatSelect bind:value={bmsSerial.parity} options={BMS_PARITIES}/></label>{#if bmsPorts.find((port)=>port.id===editingBmsId)?.batchAcquisition}<label>Response timeout (ms)<input type="number" min="10" max="10000" step="1" bind:value={bmsResponseTimeoutMs}/></label><label>Extra rest after each read (ms)<input type="number" min="0" max="20000" step="1" bind:value={bmsModuleRestMs}/></label>{/if}</div>{/if}
	{#if error}<p class="error">{error}</p>{/if}</div><footer><button class="secondary" type="button" onclick={close}>Cancel</button><button class="primary" type="submit" disabled={saving}><Check size={16}/>{saving?'Saving…':'Save'}</button></footer></form></dialog></div>{/if}

<style>
	.request-trace{margin-top:16px;padding-top:14px;border-top:1px solid #dce6f5}
	.request-trace h4{margin:0;color:#243b61;font-size:14px;font-weight:500}
	.batch-settings{margin-top:16px;padding:16px;border:1px solid #dce6f5;border-radius:10px;background:#f8faff}.batch-settings-head{display:flex;align-items:center;justify-content:space-between;gap:16px}.batch-settings h3{margin:0;color:#243b61;font-size:16px;font-weight:500}.batch-settings p{margin:5px 0 0;color:#718096;font-size:13px;line-height:1.4}.batch-settings p.inline-error{color:#b42318}.batch-actions{display:flex;gap:8px}.batch-settings-grid{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:12px;margin-top:14px}.journal-grid{grid-template-columns:repeat(4,minmax(0,1fr))}.batch-settings-grid label{display:grid;gap:6px;color:#536078;font-size:13px}.batch-settings-grid input,.batch-settings-grid select{width:100%;height:38px;padding:0 11px;border:1px solid #d7dfeb;border-radius:7px;color:#273853;background:#fff;font:inherit;font-size:14px}.batch-settings .primary:disabled{opacity:.6;cursor:wait}@media(max-width:850px){.batch-settings-head{align-items:stretch;flex-direction:column}.batch-actions{flex-wrap:wrap}.batch-settings-grid,.journal-grid{grid-template-columns:1fr}}
	.page{animation:enter .18s ease-out}.page-head{display:flex;align-items:flex-start;justify-content:space-between;gap:20px;margin-bottom:20px}.page-head h2{margin:0;color:#172b4d;font-size:24px;font-weight:500}.page-head p{margin:7px 0 0;color:#718096;font-size:16px}.primary,.secondary{display:inline-flex;align-items:center;justify-content:center;gap:8px;min-height:39px;padding:0 14px;border:1px solid transparent;border-radius:8px;cursor:pointer;font:inherit;font-size:14px;font-weight:400}.primary{color:#fff;background:#1749ad}.secondary{border-color:#d7dfeb;color:#43536e;background:#fff}.profile-switch{display:inline-flex;margin-bottom:16px;padding:3px;border-radius:9px;background:#e9eef7}.profile-switch button{height:33px;padding:0 13px;border:0;border-radius:7px;color:#65738a;background:transparent;cursor:pointer;font:inherit;font-size:13px}.profile-switch button.active{color:#1749ad;background:#fff;box-shadow:0 1px 4px rgba(30,48,79,.1)}.tabs{display:flex;gap:5px;border-bottom:1px solid #e2e8f1}.tabs button{min-height:41px;padding:0 13px;border:0;border-bottom:2px solid transparent;color:#65738b;background:transparent;cursor:pointer;font:inherit;font-size:14px}.tabs button.active{border-color:#2454b6;color:#1d4ba7}.notice,.request-error{margin:14px 0 0;padding:10px 12px;border-radius:8px;font-size:13px}.notice{display:flex;align-items:center;gap:7px;border:1px solid #cae7d5;color:#28784e;background:#f2fbf5}.request-error{border:1px solid #f3cac6;color:#b42318;background:#fff1f0}.table-wrap{overflow-x:auto;margin-top:16px;border-top:1px solid #e5ebf3;border-bottom:1px solid #e5ebf3;background:#fff}table{width:100%;min-width:820px;border-collapse:collapse}th{padding:12px 16px;border-bottom:1px solid #e7edf5;color:#79869a;background:#f8faff;font-size:12px;font-weight:500;text-align:left;text-transform:uppercase}td{padding:15px 16px;border-bottom:1px solid #edf1f6;color:#526179;font-size:14px}td strong,td small{display:block}td strong{color:#2e405f;font-weight:500}td small{margin-top:3px;color:#8792a4;font-size:12px}.actions{display:flex;justify-content:flex-end;gap:7px}.actions button{display:grid;place-items:center;width:33px;height:33px;border:1px solid #dce6fb;border-radius:7px;color:#31569f;background:#f6f9ff;cursor:pointer}.actions .delete{border-color:#f4dddb;color:#ca3026;background:#fff8f7}.empty{height:270px;text-align:center}.empty :global(svg),.empty strong,.empty span{display:block;margin-right:auto;margin-left:auto}.empty :global(svg){margin-bottom:10px;color:#6d8bd1}.empty strong{color:#33435e;font-size:16px;font-weight:500}.empty span{max-width:610px;margin-top:7px;color:#7c889d;line-height:1.45}.backdrop{position:fixed;inset:0;z-index:30;display:grid;place-items:center;padding:16px;background:rgba(24,35,58,.25)}dialog{position:relative;display:flex;flex-direction:column;width:min(540px,calc(100% - 32px));max-height:calc(100vh - 24px);margin:0;padding:0;overflow:hidden;border:1px solid #e1e6ee;border-radius:12px;background:#fff;box-shadow:0 14px 38px rgba(26,42,70,.14)}dialog header{display:flex;justify-content:space-between;padding:17px 20px 14px;border-bottom:1px solid #edf0f4}dialog header h3{margin:0;color:#1d304f;font-size:19px;font-weight:500}dialog header p{margin:4px 0 0;color:#77849a;font-size:13px}dialog header button{display:grid;place-items:center;width:32px;height:32px;border:0;color:#65728a;background:transparent;cursor:pointer}dialog form{display:flex;min-height:0;flex:1;flex-direction:column}.body{padding:18px 20px;overflow:auto}.grid{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:13px 14px}.grid label{display:grid;gap:6px;color:#536078;font-size:13px}.grid input,.grid select{width:100%;height:38px;padding:0 11px;border:1px solid #d7dfeb;border-radius:7px;color:#273853;background:#fff;font:inherit;font-size:14px}.error{margin:15px 0 0;color:#c5281c;font-size:13px}footer{display:flex;justify-content:flex-end;gap:8px;padding:11px 20px;border-top:1px solid #edf0f4}@keyframes enter{from{opacity:0;transform:translateY(4px)}to{opacity:1;transform:none}}@media(max-width:700px){.page-head{flex-direction:column}.page-head .primary{width:100%}.grid{grid-template-columns:1fr}.profile-switch{display:flex}.profile-switch button{flex:1}.tabs{overflow-x:auto}}@media(max-height:820px) and (min-width:701px){dialog{max-height:calc(100vh - 20px)}.body{padding-top:14px;padding-bottom:14px}}
</style>
