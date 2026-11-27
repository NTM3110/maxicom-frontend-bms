<script lang="ts">
    import { Cable, Check, CircleAlert, CircuitBoard, RefreshCw, SlidersHorizontal } from '@lucide/svelte';
    import { onMount } from 'svelte';
    import { monitoringLabel } from '$lib/services/bms-monitoring-history';
    import { getIoModule, saveIoConnection, saveIoControl, setIoOutput, testIoConnection, type IoConfig, type IoConnection, type IoEnvelope, type IoMode, type IoSlot } from '$lib/services/bms-io-module';

    let { canConfigure = false }: { canConfigure?: boolean } = $props();
    let current = $state<IoEnvelope | null>(null);
    let connectionDraft = $state<IoConnection>({ enabled: false, portName: '', unitId: 254 });
    let slotsDraft = $state<IoSlot[]>([
        { stringKey: null, dataAlarmTypes: [] }, { stringKey: null, dataAlarmTypes: [] }
    ]);
    let connectionBaseline = $state(''), controlBaseline = $state('');
    let connectionVersion = $state(0), controlVersion = $state(0);
    let draftMode = $state<IoMode>('AUTO');
    let baselineModeVersion = $state(0);
    let loading = $state(true), polling = $state(false), pending = $state(false);
    let pendingGroup = $state<'connection' | 'control' | null>(null);
    let error = $state(''), readError = $state(''), notice = $state('');
    let manualDialog = $state<HTMLDialogElement>();
    let confirmingManual = $state(false);
    let connectionDirty = $derived(connectionBaseline !== '' && JSON.stringify(connectionDraft) !== connectionBaseline);
    let controlDirty = $derived(controlBaseline !== '' && JSON.stringify({ mode: draftMode, slots: slotsDraft }) !== controlBaseline);
    let dirty = $derived(connectionDirty || controlDirty);
    let disposed = false;
    let generation = 0;

    function copySlots(slots: IoSlot[]): IoSlot[] {
        return slots.map(slot => ({ ...slot, dataAlarmTypes: [...slot.dataAlarmTypes] }));
    }
    function connectionValues(config: IoConfig): IoConnection {
        return { enabled: config.enabled, portName: config.portName, unitId: config.unitId };
    }
    function resetConnection(value: IoEnvelope) {
        connectionDraft = connectionValues(value.config);
        connectionBaseline = JSON.stringify(connectionDraft);
        connectionVersion = value.config.version;
    }
    function resetControl(value: IoEnvelope) {
        slotsDraft = copySlots(value.config.slots);
        draftMode = value.status.mode;
        controlBaseline = JSON.stringify({ mode: draftMode, slots: slotsDraft });
        controlVersion = value.config.version;
        baselineModeVersion = value.status.modeVersion;
    }
    function apply(value: IoEnvelope, savedGroup?: 'connection' | 'control') {
        const nextConnection = JSON.stringify(connectionValues(value.config));
        const nextControl = JSON.stringify({ mode: value.status.mode, slots: value.config.slots });
        const keepConnection = connectionDirty && savedGroup !== 'connection';
        const keepControl = controlDirty && savedGroup !== 'control';
        current = value;
        if (!keepConnection) resetConnection(value);
        else if (savedGroup === 'control' && nextConnection === connectionBaseline) {
            // Our control save advanced the shared version without changing the
            // connection baseline. Keep the edited connection, rebase only its fence.
            connectionVersion = value.config.version;
        }
        if (!keepControl) resetControl(value);
        else if (savedGroup === 'connection' && nextControl === controlBaseline) {
            // Never rebase a dirty control draft if another actor changed its
            // mode or mappings. Its old fence must still reject that overwrite.
            controlVersion = value.config.version;
            baselineModeVersion = value.status.modeVersion;
        }
        readError = '';
    }
    function message(cause: unknown): string {
        return cause instanceof Error ? cause.message : 'The I/O Module request failed.';
    }
    async function load() {
        if (disposed || polling || pending) return;
        polling = true;
        const request = ++generation;
        try {
            const value = await getIoModule();
            if (!disposed && request === generation) apply(value);
        } catch (cause) {
            if (!disposed && request === generation) readError = message(cause);
        } finally {
            polling = false;
            if (!disposed && request === generation) loading = false;
        }
    }
    async function mutate(action: () => Promise<IoEnvelope>, success: string, savedGroup?: 'connection' | 'control') {
        if (!canConfigure || pending || disposed) return;
        pending = true; pendingGroup = savedGroup ?? null; error = ''; notice = '';
        const request = ++generation;
        try {
            const value = await action();
            if (!disposed && request === generation) {
                apply(value, savedGroup);
                notice = success;
                manualDialog?.close();
            }
        } catch (cause) {
            if (!disposed && request === generation) error = message(cause);
        } finally {
            if (!disposed && request === generation) { pending = false; pendingGroup = null; loading = false; }
        }
    }
    function validConnection(): boolean {
        if (!canConfigure || pending || disposed || !current || (!connectionDirty && !connectionNeedsApply())) return false;
        error = ''; notice = '';
        if (!Number.isInteger(connectionDraft.unitId) || connectionDraft.unitId < 1 || connectionDraft.unitId > 254) {
            error = 'Device address must be an integer from 1 to 254.'; return false;
        }
        if (connectionDraft.enabled && !connectionDraft.portName) { error = 'Select PORT1, PORT2 or PORT3.'; return false; }
        return true;
    }
    function connectionNeedsApply(): boolean {
        return current?.config.enabled === true && current.status.connection !== 'ONLINE';
    }
    async function saveConnection() {
        if (!validConnection()) return;
        const settings = { ...connectionDraft }, version = connectionVersion;
        await mutate(() => saveIoConnection(settings, version), 'I/O Module connection saved.', 'connection');
    }
    function validControl(): boolean {
        if (!canConfigure || pending || disposed || !current || !controlDirty) return false;
        error = ''; notice = '';
        if (!current.config.enabled && draftMode === 'MANUAL_TEST') {
            error = 'Enable and save the connection before selecting Manual Test.'; return false;
        }
        const [first, second] = slotsDraft;
        if (draftMode === 'AUTO' && first.stringKey && first.stringKey === second.stringKey) {
            error = 'Choose a different string for each output pair.'; return false;
        }
        return true;
    }
    async function persistControl() {
        if (!validControl()) return;
        const settings = { mode: draftMode, slots: copySlots(slotsDraft) };
        const version = controlVersion, modeVersion = baselineModeVersion;
        await mutate(() => saveIoControl(settings, version, modeVersion), 'I/O Module control settings saved.', 'control');
    }
    async function saveControl() {
        if (!validControl()) return;
        if (draftMode === 'MANUAL_TEST' && current?.status.mode !== 'MANUAL_TEST') {
            confirmingManual = true; manualDialog?.showModal();
            return;
        }
        await persistControl();
    }
    async function confirmManualSave() {
        if (!confirmingManual || !manualDialog?.open || draftMode !== 'MANUAL_TEST') return;
        await persistControl();
    }
    function cancelConnectionEdits() {
        if (pending || !current) return;
        resetConnection(current); error = '';
    }
    function cancelControlEdits() {
        if (pending || !current) return;
        resetControl(current); error = '';
    }
    function connectionTestRunning(): boolean {
        return current?.status.connectionTest?.status === 'RUNNING';
    }
    async function testConnection() {
        if (!canConfigure || pending || disposed || !current?.config.enabled || connectionTestRunning()) return;
        if (connectionDirty) {
            error = 'Save or cancel your connection changes before testing the connection.';
            return;
        }
        const version = current.config.version;
        await mutate(() => testIoConnection(version), '');
    }
    function selectAlarm(slotIndex: number, alarm: string, checked: boolean) {
        if (!canConfigure || pending || draftMode === 'MANUAL_TEST') return;
        const slot = slotsDraft[slotIndex];
        slot.dataAlarmTypes = checked ? [...new Set([...slot.dataAlarmTypes, alarm])]
            : slot.dataAlarmTypes.filter(value => value !== alarm);
    }
    async function writeOutput(channel: number, value: boolean) {
        if (!canConfigure || pending || !current?.config.enabled || current.status.mode !== 'MANUAL_TEST'
            || current.status.connection !== 'ONLINE' || readError
            || !Number.isInteger(channel) || channel < 1 || channel > 4) return;
        const output = current.status.outputs.find(output => output.channel === channel);
        if (!output || output.pending || output.actual === null) return;
        const version = current.status.modeVersion;
        await mutate(() => setIoOutput(channel, value, version), `DO${channel} command accepted. Waiting for relay readback.`);
    }
    function bit(value: boolean | null): string { return value === null ? 'Unknown' : value ? 'ON' : 'OFF'; }
    function observed(value: boolean | null): boolean | null {
        return current?.status.connection === 'ONLINE' && !readError ? value : null;
    }
    function idleReturnBlocked(): boolean {
        return pending || dirty || confirmingManual || connectionTestRunning() || current?.status.mode === 'MANUAL_TEST';
    }
    function stringLabel(key: string | null): string {
        if (!key) return 'Not assigned';
        const string = current?.strings.find(string => string.stringKey === key);
        return string?.alias ? `${string.alias} (${key})` : key;
    }
    onMount(() => {
        disposed = false; void load();
        const timer = setInterval(() => { void load(); }, 2000);
        return () => { disposed = true; generation++; clearInterval(timer); };
    });
</script>

<section class="page" data-idle-return-blocked={idleReturnBlocked()}>
    <header class="page-head">
        <div class="heading"><span class="page-icon"><CircuitBoard size={23}/></span><div><h2>I/O Module</h2><p>Lonhand LH-IO404-485 · 4 digital inputs and 4 alarm relay outputs</p></div></div>
        <button class="secondary" type="button" onclick={load} disabled={pending || polling}><RefreshCw size={16}/>Refresh</button>
    </header>
    {#if readError}<div class="message error" role="alert">{readError} Relay readback is unavailable until communication recovers.</div>{/if}
    {#if error && !confirmingManual}<div class="message error" role="alert">{error}</div>{/if}
    {#if notice}<div class="message notice" role="status"><Check size={16}/>{notice}</div>{/if}
    {#if loading && !current}<div class="panel empty">Loading I/O Module configuration…</div>{:else if !current}
        <div class="panel empty">I/O Module status is unavailable. Check the backend connection, then refresh.</div>
    {:else}
        <section class="panel connection">
            <header class="panel-head"><div><h3><Cable size={18}/>Connection</h3><p>Choose onboard PORT1, PORT2 or PORT3. PORT3 is the default.</p></div><span class:online={current.status.connection === 'ONLINE' && !readError} class="badge">{readError ? 'Status unavailable' : current.status.connection.replaceAll('_', ' ')}</span></header>
            <fieldset disabled={!canConfigure || pending}>
                <label class="enable"><input type="checkbox" bind:checked={connectionDraft.enabled}/><span>Enable I/O Module</span></label>
                <div class="form-grid">
                    <label class="port-field">Onboard RS485 port<select bind:value={connectionDraft.portName}><option value="">Select an onboard port</option>{#each current.ports as port}<option value={port.portName} disabled={!port.available && !port.selected}>{port.displayName}{!port.available ? ` — ${port.reason || port.ownerIds.join(', ') || 'Unavailable'}` : ''}</option>{/each}</select></label>
                    <label>Device address<input type="number" min="1" max="254" step="1" bind:value={connectionDraft.unitId}/></label>
                </div>
            </fieldset>
            <div class="serial-readout" aria-label="Saved serial format"><div><span>Baud rate</span><strong>{current.config.baudRate}</strong></div><div><span>Data bits</span><strong>{current.config.dataBits}</strong></div><div><span>Parity</span><strong>{{ NONE: 'None', EVEN: 'Even', ODD: 'Odd', MARK: 'Mark', SPACE: 'Space' }[current.config.parity]}</strong></div><div><span>Stop bits</span><strong>{current.config.stopBits === 'ONE' ? '1' : current.config.stopBits === 'TWO' ? '2' : '1.5'}</strong></div></div>
            <p class="hint">The saved connection's baud rate, data bits, parity and stop bits are configured in Serial &amp; TCP.</p>
            {#if canConfigure}<footer class="config-actions"><span>{connectionDirty ? 'Unsaved connection changes' : connectionNeedsApply() ? 'Save to retry the connection' : 'Connection settings saved'}</span><div><button class="secondary" type="button" onclick={cancelConnectionEdits} disabled={pending || !connectionDirty}>Cancel connection changes</button><button class="primary" type="button" onclick={saveConnection} disabled={pending || (!connectionDirty && !connectionNeedsApply())}>{pendingGroup === 'connection' ? 'Saving connection…' : 'Save connection'}</button></div></footer>{/if}
            <p class="hint">Saving connection settings restarts I/O communication. Control settings and alarm mappings are saved separately.</p>
            <p class="hint">Use a port dedicated to this I/O module. Ports assigned to battery strings are unavailable. Address 254 is the default for a single I/O module, or enter the module's configured individual address. Saving changes only the BMS connection settings.</p>
            {#if current.ports.length === 0}<p class="hint warning-text">Onboard port information is unavailable. Refresh to load PORT1, PORT2 and PORT3.</p>{/if}
            {#if current.status.lastError}<div class="message error" role="status">{current.status.lastError}</div>{/if}
            <div class="connection-status"><span>Last successful read: <strong>{current.status.lastReadAt ? new Date(current.status.lastReadAt).toLocaleString() : 'Not yet read'}</strong></span><span>Alarm source: <strong>{current.status.sourceReady ? 'Ready' : 'Waiting for confirmed alarm data'}</strong></span></div>
            <div class="connection-test-actions">
                <div><p>Test the saved connection by reading the four relay states and four inputs. This test does not switch relay outputs.</p>{#if canConfigure && connectionDirty}<p class="warning-text">Save or cancel your connection changes before testing.</p>{/if}</div>
                {#if canConfigure}<button class="secondary" type="button" onclick={testConnection} disabled={pending || !current.config.enabled || connectionDirty || connectionTestRunning()}><Cable size={16}/>{connectionTestRunning() ? 'Testing connection…' : 'Test connection'}</button>{/if}
            </div>
            {#if current.status.connectionTest}
                {@const result = current.status.connectionTest}
                <section class="connection-test-result" aria-labelledby="connection-test-title">
                    <div class="test-heading"><h4 id="connection-test-title">Connection test result</h4><span class="badge" class:online={result.status === 'PASSED'} class:failed={result.status === 'FAILED'} role="status">{result.status === 'RUNNING' ? 'Testing' : result.status === 'PASSED' ? 'Passed' : 'Failed'}</span></div>
                    <p class="test-times">Started {new Date(result.startedAt).toLocaleString()}{#if result.finishedAt} · Finished {new Date(result.finishedAt).toLocaleString()}{/if}</p>
                    <ol class="connection-test-log" aria-label="Connection test log">
                        {#each result.log as entry}<li><time datetime={entry.timestamp}>{new Date(entry.timestamp).toLocaleTimeString()}</time><span class="test-step">{entry.step}</span><span>{entry.message}</span></li>{/each}
                    </ol>
                </section>
            {/if}
        </section>

        <section class="panel">
            <header class="panel-head"><div><h3>Control settings</h3><p>Each string has one selected-data output and one sensor-failure output.</p>{#if draftMode === 'MANUAL_TEST'}<p class="warning-text">Mapping is ignored in Manual Test. Selections are retained for Auto; no battery string is required for manual control.</p>{/if}</div></header>
            <fieldset class="control-mode-config" disabled={!canConfigure || pending}>
                <label class="control-mode-field">Control mode<select bind:value={draftMode}><option value="AUTO">Auto - follow alarm mapping</option><option value="MANUAL_TEST" disabled={!current.config.enabled}>Manual Test - direct relay control</option></select></label>
                <p class="hint">Control mode changes apply with Save control settings. A backend restart returns the mode to Auto.</p>
                {#if draftMode !== current.status.mode}<p class="hint warning-text">Unsaved mode selection. {current.status.mode === 'AUTO' ? 'Automatic alarm control is still active' : 'Manual Test is still active'} until you save control settings.</p>{/if}
                {#if !current.config.enabled}<p class="hint">Enable and save the connection before selecting Manual Test.</p>{/if}
            </fieldset>
            <div class="slot-grid">{#each slotsDraft as slot, index}<fieldset class="slot" disabled={!canConfigure || pending || draftMode === 'MANUAL_TEST'}>
                <legend>Output pair {index + 1} · DO{index * 2 + 1} / DO{index * 2 + 2}</legend>
                <label>Battery string<select bind:value={slot.stringKey}><option value={null}>Not assigned</option>{#each current.strings as string}<option value={string.stringKey} disabled={slotsDraft[1 - index]?.stringKey === string.stringKey}>{string.alias || string.stringKey} ({string.stringKey})</option>{/each}{#if slot.stringKey && !current.strings.some(string => string.stringKey === slot.stringKey)}<option value={slot.stringKey}>{slot.stringKey} — Not configured</option>{/if}</select></label>
                <h4>DO{index * 2 + 1} · Data alarms</h4>
                <p class="hint">The relay turns ON when any selected alarm is confirmed active.</p>
                <div class="alarm-options">{#each current.dataAlarmTypes as alarm}<label><input type="checkbox" checked={slot.dataAlarmTypes.includes(alarm)} onchange={event => selectAlarm(index, alarm, event.currentTarget.checked)}/><span>{monitoringLabel(alarm)}</span></label>{/each}</div>
                <p class="sensor-source"><CircleAlert size={15}/><span>DO{index * 2 + 2} · Sensor-module failure is always mapped separately.</span></p>
            </fieldset>{/each}</div>
            {#if canConfigure}<footer class="config-actions"><span>{controlDirty ? 'Unsaved control settings' : 'Control settings saved'}</span><div><button class="secondary" type="button" onclick={cancelControlEdits} disabled={pending || !controlDirty}>Cancel control changes</button><button class="primary" type="button" onclick={saveControl} disabled={pending || !controlDirty}>{pendingGroup === 'control' ? 'Saving control settings…' : 'Save control settings'}</button></div></footer>{/if}
        </section>

        <section class="panel">
            <header class="panel-head"><div><h3><SlidersHorizontal size={18}/>Relay control</h3><p>Relay state comes from module readback. A command acknowledgement is not confirmed readback.</p></div><span class:manual={current.status.mode === 'MANUAL_TEST'} class="badge">{current.status.mode === 'AUTO' ? 'Automatic' : 'Manual Test'}</span></header>
            <div class="mode-row"><p>{current.status.mode === 'AUTO' ? 'Outputs follow the confirmed alarms for their assigned strings.' : 'Manual Test ignores all alarm mapping. All four outputs can be controlled directly.'}</p></div>
            {#if current.status.mode === 'MANUAL_TEST'}<div class="message warning" role="status"><CircleAlert size={17}/><span>Automatic alarm relay control is OFF. Select Auto in Control settings and save when testing is complete. A backend restart returns the mode to Auto.</span></div>{/if}
            <div class="output-grid">{#each current.status.outputs as output}<article class="output-card">
                <div class="io-title"><strong>DO{output.channel}</strong><span class:on={observed(output.actual) === true} class="bit">{bit(observed(output.actual))}</span></div>
                <h4>{current.status.mode === 'MANUAL_TEST' ? 'Manual control' : output.kind === 'DATA_ALARM' ? 'Data alarm' : 'Sensor-module failure'}</h4><p>{current.status.mode === 'MANUAL_TEST' ? 'Alarm mapping ignored' : stringLabel(output.stringKey)}</p>
                <dl><div><dt>Requested state</dt><dd>{bit(output.desired)}</dd></div><div><dt>Readback</dt><dd>{output.pending ? 'Pending' : output.confirmed && observed(output.actual) !== null ? 'Confirmed' : 'Not synchronized'}</dd></div><div><dt>{current.status.mode === 'MANUAL_TEST' ? 'Control source' : 'Alarm source'}</dt><dd>{current.status.mode === 'MANUAL_TEST' ? 'Manual Test' : output.sourceState.replaceAll('_', ' ')}</dd></div></dl>
                {#if current.status.mode === 'AUTO' && output.activeAlarms.length}<p class="active-alarms">{output.activeAlarms.map(monitoringLabel).join(', ')}</p>{/if}
                {#if canConfigure && current.status.mode === 'MANUAL_TEST'}<div class="relay-buttons"><button class="secondary" type="button" onclick={() => writeOutput(output.channel, true)} disabled={pending || output.pending || observed(output.actual) === null}>ON</button><button class="secondary" type="button" onclick={() => writeOutput(output.channel, false)} disabled={pending || output.pending || observed(output.actual) === null}>OFF</button></div>{/if}
            </article>{/each}</div>
        </section>

        <section class="panel">
            <header class="panel-head"><div><h3>Digital inputs</h3><p>Live input state from the module.</p></div></header>
            <div class="input-grid">{#each current.status.inputs as input}<article><strong>DI{input.channel}</strong><span class:on={observed(input.value) === true} class="bit">{bit(observed(input.value))}</span></article>{/each}</div>
        </section>
        {#if !canConfigure}<p class="hint">Your account has read-only access. An administrator can configure the module and test relays.</p>{/if}
    {/if}

    <dialog bind:this={manualDialog} aria-labelledby="manual-test-title" aria-describedby="manual-test-scope" onclose={() => confirmingManual = false} oncancel={event => { if (pending) event.preventDefault(); }}>
        <h3 id="manual-test-title">Save and enable Manual Test?</h3>
        <p id="manual-test-scope">Saving these control settings will stop automatic alarm control of all four outputs. Alarm mapping is ignored in Manual Test; you can turn each output ON or OFF without assigning a battery string.</p>
        <p>Select Auto in Control settings and save after testing to apply the confirmed alarms again. Changing mode does not turn all relays OFF.</p>
        {#if error}<div class="message error" role="alert">{error}</div>{/if}
        <div class="dialog-actions"><button class="secondary" type="button" disabled={pending} onclick={() => manualDialog?.close()}>Cancel</button><button class="primary" type="button" disabled={pending} onclick={confirmManualSave}>{pending ? 'Saving…' : 'Save and enable Manual Test'}</button></div>
    </dialog>
</section>

<style>
    .page { color: #40516f; animation: enter .18s ease-out; }
    .page-head, .heading, .panel-head, .mode-row, .config-actions { display: flex; align-items: center; justify-content: space-between; gap: 16px; }
    .page-head { margin-bottom: 20px; }
    .heading { justify-content: flex-start; gap: 12px; }
    .page-icon { display: grid; place-items: center; flex: 0 0 40px; height: 40px; border-radius: 10px; background: #eaf0ff; color: #2653ba; }
    h2 { margin: 0; color: #172b4d; font-size: 24px; font-weight: 500; }
    .heading p { margin: 6px 0 0; color: #718096; font-size: 14px; }
    .panel { margin-bottom: 18px; padding: 20px; border: 1px solid #e1e7f0; border-radius: 12px; background: #fff; }
    .panel-head { align-items: flex-start; margin-bottom: 18px; }
    h3 { display: flex; align-items: center; gap: 8px; margin: 0; color: #263858; font-size: 17px; font-weight: 500; }
    .panel-head p, .mode-row p { margin: 6px 0 0; color: #718096; font-size: 13px; line-height: 1.5; }
    .badge { flex-shrink: 0; padding: 5px 10px; border-radius: 14px; background: #eef1f5; color: #65738b; font-size: 12px; }
    .badge.online { background: #eaf8ef; color: #28784e; }
    .badge.manual { color: #855c12; background: #fff3d5; }
    fieldset { min-width: 0; margin: 0; padding: 0; border: 0; }
    label { display: grid; gap: 7px; color: #536078; font-size: 13px; }
    .enable { display: flex; align-items: center; gap: 9px; margin-bottom: 17px; font-size: 14px; }
    .control-mode-field { max-width: 380px; }
    .control-mode-config { margin-bottom: 18px; }
    input[type='checkbox'] { width: 17px; height: 17px; accent-color: #1749ad; flex-shrink: 0; }
    .form-grid { display: grid; grid-template-columns: repeat(3, minmax(0, 1fr)); gap: 14px; }
    .serial-readout { display: grid; grid-template-columns: repeat(4, minmax(0, 1fr)); gap: 12px; margin-top: 16px; padding: 13px; border: 1px solid #edf0f4; border-radius: 7px; background: #f8faff; }
    .serial-readout div { display: grid; gap: 5px; }
    .serial-readout span { color: #718096; font-size: 12px; }
    .serial-readout strong { color: #43536e; font-size: 13px; font-weight: 500; }
    .port-field { grid-column: span 2; }
    input[type='number'], select { box-sizing: border-box; width: 100%; min-width: 0; height: 40px; padding: 0 10px; border: 1px solid #d7dfeb; border-radius: 7px; color: #273853; background: #fff; font: inherit; }
    .hint { color: #7b879a; font-size: 12px; line-height: 1.6; }
    .connection > .hint { margin: 13px 0; }
    .connection-status { display: flex; flex-wrap: wrap; gap: 8px 24px; padding-top: 14px; border-top: 1px solid #edf0f4; color: #718096; font-size: 12px; }
    .connection-status strong { color: #536078; font-weight: 500; }
    .connection-test-actions { display: flex; align-items: center; justify-content: space-between; gap: 16px; margin-top: 16px; }
    .connection-test-actions p { margin: 0; color: #718096; font-size: 12px; line-height: 1.6; }
    .connection-test-actions p.warning-text { margin-top: 5px; color: #855c12; }
    .connection-test-actions button { flex-shrink: 0; }
    .connection-test-result { margin-top: 16px; padding: 15px; border: 1px solid #e1e7f0; border-radius: 9px; background: #f8faff; }
    .test-heading { display: flex; align-items: center; justify-content: space-between; gap: 12px; }
    .test-heading h4 { margin: 0; }
    .badge.failed { color: #b42318; background: #ffebe8; }
    .test-times { margin: 8px 0 12px; color: #718096; font-size: 12px; line-height: 1.6; }
    .connection-test-log { display: grid; gap: 10px; max-height: 280px; overflow: auto; margin: 0; padding: 0; list-style: none; }
    .connection-test-log li { display: grid; grid-template-columns: 85px 105px minmax(0, 1fr); align-items: start; gap: 10px; color: #43536e; font-size: 12px; line-height: 1.6; }
    .connection-test-log time { color: #718096; }
    .connection-test-log span { white-space: pre-wrap; overflow-wrap: anywhere; }
    .test-step { font-weight: 500; }
    .slot-grid { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 16px; }
    .slot { padding: 16px; border: 1px solid #e1e7f0; border-radius: 9px; }
    legend { padding: 0 5px; color: #31415c; font-size: 14px; font-weight: 500; }
    h4 { margin: 18px 0 6px; color: #31415c; font-size: 14px; font-weight: 500; }
    .slot .hint { margin: 0 0 12px; }
    .alarm-options { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 11px 15px; }
    .alarm-options label { display: flex; align-items: flex-start; gap: 7px; font-size: 12px; line-height: 1.5; }
    .alarm-options input { margin: 0; }
    .sensor-source { display: flex; align-items: flex-start; gap: 7px; margin: 17px 0 0; padding-top: 13px; border-top: 1px solid #edf0f4; color: #65738b; font-size: 12px; line-height: 1.5; }
    .sensor-source :global(svg) { flex-shrink: 0; }
    .config-actions { margin-top: 18px; padding-top: 15px; border-top: 1px solid #edf0f4; }
    .config-actions > span { color: #7b879a; font-size: 12px; }
    .config-actions > div, .dialog-actions, .relay-buttons { display: flex; gap: 8px; }
    .primary, .secondary { display: inline-flex; justify-content: center; align-items: center; gap: 7px; min-height: 39px; padding: 0 14px; border: 1px solid transparent; border-radius: 7px; font: inherit; font-size: 13px; cursor: pointer; }
    .primary { color: #fff; background: #1749ad; }
    .secondary { border-color: #d7dfeb; color: #43536e; background: #fff; }
    button:disabled { opacity: .55; cursor: default; }
    :is(input, select):disabled, fieldset:disabled { opacity: .75; }
    .mode-row { margin-bottom: 17px; }
    .mode-row p { margin: 0; }
    .message { display: flex; align-items: flex-start; gap: 8px; margin-bottom: 16px; padding: 11px 13px; border: 1px solid; border-radius: 8px; font-size: 13px; line-height: 1.6; }
    .message :global(svg) { flex-shrink: 0; margin-top: 2px; }
    .error { color: #b42318; border-color: #f3cac6; background: #fff1f0; }
    .notice { color: #28784e; border-color: #cae7d5; background: #f2fbf5; }
    .warning { color: #855c12; border-color: #eedaa7; background: #fff9eb; }
    .warning-text { color: #855c12; }
    .output-grid, .input-grid { display: grid; grid-template-columns: repeat(4, minmax(0, 1fr)); gap: 13px; }
    .output-card { min-width: 0; padding: 15px; border: 1px solid #e1e7f0; border-radius: 9px; background: #fcfdff; }
    .io-title, .input-grid article { display: flex; align-items: center; justify-content: space-between; gap: 8px; }
    .io-title strong, .input-grid strong { color: #31415c; font-size: 14px; font-weight: 500; }
    .bit { padding: 4px 9px; border-radius: 12px; color: #65738b; background: #eef1f5; font-size: 12px; }
    .bit.on { color: #28784e; background: #e5f5eb; }
    .output-card h4 { margin: 13px 0 5px; }
    .output-card p { margin: 0; overflow-wrap: anywhere; color: #718096; font-size: 12px; line-height: 1.5; }
    dl { margin: 15px 0 0; font-size: 12px; }
    dl > div { display: flex; justify-content: space-between; align-items: flex-start; gap: 8px; margin-top: 8px; }
    dt { color: #7b879a; } dd { margin: 0; color: #43536e; text-align: right; }
    .output-card .active-alarms { margin-top: 12px; color: #855c12; }
    .relay-buttons { margin-top: 14px; }
    .relay-buttons button { flex: 1; }
    .input-grid article { padding: 16px; border: 1px solid #e1e7f0; border-radius: 9px; }
    .empty { padding: 38px 20px; text-align: center; color: #718096; font-size: 14px; }
    dialog { box-sizing: border-box; width: min(530px, calc(100% - 32px)); padding: 24px; border: 1px solid #dfe6f0; border-radius: 12px; color: #40516f; box-shadow: 0 16px 48px #172b4d33; }
    dialog::backdrop { background: #172b4d66; }
    dialog h3 { margin: 0 0 13px; font-size: 19px; }
    dialog p { font-size: 14px; line-height: 1.6; }
    .dialog-actions { justify-content: flex-end; margin-top: 20px; }
    @keyframes enter { from { opacity: 0; transform: translateY(4px); } }
    @media (max-width: 1100px) { .form-grid { grid-template-columns: repeat(3, minmax(0, 1fr)); } .output-grid { grid-template-columns: repeat(2, minmax(0, 1fr)); } }
    @media (max-width: 720px) { .page-head, .panel-head, .mode-row, .config-actions, .connection-test-actions { align-items: flex-start; flex-direction: column; } .connection-test-log li { grid-template-columns: 85px minmax(0, 1fr); } .connection-test-log li > span:last-child { grid-column: 1 / -1; } .slot-grid { grid-template-columns: 1fr; } .form-grid { grid-template-columns: repeat(2, minmax(0, 1fr)); } .input-grid { grid-template-columns: repeat(2, minmax(0, 1fr)); } .heading p { line-height: 1.5; } }
    @media (max-width: 420px) { .panel { padding: 15px; } .alarm-options, .output-grid { grid-template-columns: 1fr; } .serial-readout { grid-template-columns: repeat(2, minmax(0, 1fr)); } .config-actions > div { flex-wrap: wrap; } .form-grid { grid-template-columns: 1fr; } .port-field { grid-column: auto; } .dialog-actions { flex-direction: column-reverse; } }
</style>
