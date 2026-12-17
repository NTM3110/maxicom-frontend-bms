<script lang="ts">
    import { Check, CircleAlert, RefreshCw } from '@lucide/svelte';
    import { onMount } from 'svelte';
    import { getIoModule, saveIoControl, type IoEnvelope, type IoSlot } from '$lib/services/bms-io-module';
    import { monitoringLabel } from '$lib/services/bms-monitoring-history';

    let { canConfigure }: { canConfigure: boolean } = $props();
    let current = $state<IoEnvelope | null>(null);
    let slots = $state<IoSlot[]>([]);
    let baseline = $state('');
    let expectedVersion = $state(0);
    let expectedModeVersion = $state(0);
    let loading = $state(true);
    let saving = $state(false);
    let error = $state('');
    let notice = $state('');
    let disposed = false;
    let dirty = $derived(baseline !== '' && JSON.stringify(slots) !== baseline);
    let stale = $derived(dirty && current !== null
        && (current.config.version !== expectedVersion || current.status.modeVersion !== expectedModeVersion));

    function resetDraft(value: IoEnvelope) {
        slots = value.config.slots.map(slot => ({ ...slot, dataAlarmTypes: [...slot.dataAlarmTypes] }));
        baseline = JSON.stringify(slots);
        expectedVersion = value.config.version;
        expectedModeVersion = value.status.modeVersion;
    }

    function errorMessage(cause: unknown): string {
        return cause instanceof Error ? cause.message : 'The I/O Module request failed.';
    }

    async function load() {
        loading = true;
        error = '';
        notice = '';
        try {
            const value = await getIoModule();
            if (disposed) return;
            current = value;
            if (!dirty) {
                resetDraft(value);
            } else if (JSON.stringify(value.config.slots) === baseline && value.status.modeVersion === expectedModeVersion) {
                expectedVersion = value.config.version;
            }
        } catch (cause) {
            if (!disposed) error = errorMessage(cause);
        } finally {
            if (!disposed) loading = false;
        }
    }

    function selectAlarm(index: number, alarm: string, checked: boolean) {
        const slot = slots[index];
        slot.dataAlarmTypes = checked ? [...new Set([...slot.dataAlarmTypes, alarm])]
            : slot.dataAlarmTypes.filter(value => value !== alarm);
    }

    function cancel() {
        if (!current) return;
        resetDraft(current);
        error = '';
        notice = '';
    }

    async function save() {
        if (!canConfigure || !current || loading || saving || !dirty || stale || current.status.mode !== 'AUTO') return;
        error = '';
        notice = '';
        const [first, second] = slots;
        if (first.stringKey && first.stringKey === second.stringKey) {
            error = 'Choose a different string for each output pair.';
            return;
        }
        saving = true;
        try {
            const value = await saveIoControl({ mode: current.status.mode, slots }, expectedVersion, expectedModeVersion);
            if (disposed) return;
            current = value;
            resetDraft(value);
            notice = 'I/O relay mapping saved.';
        } catch (cause) {
            if (!disposed) error = errorMessage(cause);
        } finally {
            if (!disposed) saving = false;
        }
    }

    onMount(() => {
        disposed = false;
        void load();
        return () => { disposed = true; };
    });
</script>

<section class="panel" data-idle-return-blocked={dirty || saving}>
    <header class="panel-head">
        <div>
            <h3>I/O Module relay mapping</h3>
            <p>Each assigned string has one selected-data alarm relay and one sensor-module failure relay.</p>
        </div>
        <button class="secondary" type="button" onclick={load} disabled={loading || saving}><RefreshCw size={16}/>Refresh</button>
    </header>
    {#if error}<div class="message error" role="alert">{error}</div>{/if}
    {#if notice}<div class="message notice" role="status"><Check size={16}/>{notice}</div>{/if}
    {#if current}
        {#if stale}<p class="message warning" role="status">The saved relay mapping or control mode changed. Cancel your changes to load the latest settings.</p>{/if}
        {#if current.status.mode === 'MANUAL_TEST'}
            <p class="message warning" role="status">Select Auto on the I/O Module page to edit the saved relay mapping.</p>
        {/if}
        <div class="slot-grid">
            {#each slots as slot, index}
                <fieldset class="slot" disabled={!canConfigure || loading || saving || stale || current.status.mode === 'MANUAL_TEST'}>
                    <legend>Output pair {index + 1} · DO{index * 2 + 1} / DO{index * 2 + 2}</legend>
                    <label>Battery string
                        <select bind:value={slot.stringKey}>
                            <option value={null}>Not assigned</option>
                            {#each current.strings as string (string.stringKey)}
                                <option value={string.stringKey} disabled={slots[1 - index]?.stringKey === string.stringKey}>
                                    {string.alias ? `${string.alias} (${string.stringKey})` : string.stringKey}
                                </option>
                            {/each}
                            {#if slot.stringKey && !current.strings.some(string => string.stringKey === slot.stringKey)}
                                <option value={slot.stringKey}>{slot.stringKey} — Not configured</option>
                            {/if}
                        </select>
                    </label>
                    <h4>DO{index * 2 + 1} · Data alarms</h4>
                    <p class="hint">The relay turns ON when any selected alarm is confirmed active.</p>
                    <div class="alarm-options">
                        {#each current.dataAlarmTypes as alarm (alarm)}
                            <label>
                                <input type="checkbox" checked={slot.dataAlarmTypes.includes(alarm)} onchange={event => selectAlarm(index, alarm, event.currentTarget.checked)}/>
                                <span>{monitoringLabel(alarm)}</span>
                            </label>
                        {/each}
                    </div>
                    <p class="sensor-source"><CircleAlert size={15}/><span>DO{index * 2 + 2} · Sensor-module failure</span></p>
                </fieldset>
            {/each}
        </div>
        {#if canConfigure}
            <footer class="config-actions">
                <span>{dirty ? 'Unsaved relay mapping' : 'Relay mapping saved'}</span>
                <div>
                    <button class="secondary" type="button" onclick={cancel} disabled={loading || saving || !dirty}>Cancel changes</button>
                    <button class="primary" type="button" onclick={save} disabled={loading || saving || !dirty || stale || current.status.mode === 'MANUAL_TEST'}>{saving ? 'Saving…' : 'Save relay mapping'}</button>
                </div>
            </footer>
        {/if}
    {:else if loading}
        <p class="hint" role="status">Loading I/O relay mapping…</p>
    {/if}
</section>

<style>
    .panel { padding: 20px; border: 1px solid #e1e7f0; border-radius: 12px; background: #fff; }
    .panel-head, .config-actions { display: flex; justify-content: space-between; gap: 16px; }
    .panel-head { align-items: flex-start; margin-bottom: 18px; }
    h3 { margin: 0; color: #263858; font-size: 17px; font-weight: 500; }
    .panel-head p { margin: 6px 0 0; color: #718096; font-size: 13px; line-height: 1.5; }
    .slot-grid { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 16px; }
    .slot { min-width: 0; margin: 0; padding: 16px; border: 1px solid #e1e7f0; border-radius: 9px; }
    .slot:disabled { opacity: .75; }
    legend { padding: 0 5px; color: #31415c; font-size: 14px; font-weight: 500; }
    label { display: grid; gap: 7px; color: #536078; font-size: 13px; }
    select { box-sizing: border-box; width: 100%; min-width: 0; height: 40px; padding: 0 10px; border: 1px solid #d7dfeb; border-radius: 7px; color: #273853; background: #fff; font: inherit; }
    h4 { margin: 18px 0 6px; color: #31415c; font-size: 14px; font-weight: 500; }
    .hint { margin: 0 0 12px; color: #7b879a; font-size: 12px; line-height: 1.6; }
    .alarm-options { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 11px 15px; }
    .alarm-options label { display: flex; align-items: flex-start; gap: 7px; font-size: 12px; line-height: 1.5; }
    .alarm-options input { width: 17px; height: 17px; margin: 0; accent-color: #1749ad; flex-shrink: 0; }
    .sensor-source { display: flex; align-items: flex-start; gap: 7px; margin: 17px 0 0; padding-top: 13px; border-top: 1px solid #edf0f4; color: #65738b; font-size: 12px; line-height: 1.5; }
    .sensor-source :global(svg) { flex-shrink: 0; }
    .config-actions { align-items: center; margin-top: 18px; padding-top: 15px; border-top: 1px solid #edf0f4; }
    .config-actions > span { color: #7b879a; font-size: 12px; }
    .config-actions > div { display: flex; flex-wrap: wrap; gap: 8px; }
    .primary, .secondary { display: inline-flex; justify-content: center; align-items: center; gap: 7px; min-height: 39px; padding: 0 14px; border: 1px solid transparent; border-radius: 7px; font: inherit; font-size: 13px; cursor: pointer; }
    .primary { color: #fff; background: #1749ad; }
    .secondary { border-color: #d7dfeb; color: #43536e; background: #fff; }
    button:disabled { opacity: .55; cursor: default; }
    .message { display: flex; align-items: flex-start; gap: 8px; margin: 0 0 16px; padding: 11px 13px; border: 1px solid; border-radius: 8px; font-size: 13px; line-height: 1.6; }
    .error { color: #b42318; border-color: #f3cac6; background: #fff1f0; }
    .notice { color: #28784e; border-color: #cae7d5; background: #f2fbf5; }
    .warning { color: #855c12; border-color: #eedaa7; background: #fff9eb; }
    @media (max-width: 720px) {
        .panel-head, .config-actions { align-items: flex-start; flex-direction: column; }
        .slot-grid { grid-template-columns: 1fr; }
    }
    @media (max-width: 420px) {
        .panel { padding: 15px; }
        .alarm-options { grid-template-columns: 1fr; }
    }
</style>
