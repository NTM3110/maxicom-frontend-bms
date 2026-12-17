<script lang="ts">
    import { onMount } from 'svelte';
    import { Check, RefreshCw, Server } from '@lucide/svelte';
    import {
        getBmsModbusServer, updateBmsModbusAlarmMapping, type BmsModbusServerState
    } from '$lib/services/bms-api';
    import PanelHead from './MaintenancePanelHead.svelte';

    let { canConfigure }: { canConfigure: boolean } = $props();
    let serverState = $state<BmsModbusServerState | null>(null);
    let draft = $state<string[]>([]);
    let loading = $state(true);
    let saving = $state(false);
    let error = $state('');
    let notice = $state('');

    const savedTypes = $derived(serverState?.dataAlarmTypes ?? []);
    const options = $derived((serverState?.registerMap?.alarmBits ?? []).flatMap(
        ({ alarmType, label }) => alarmType === undefined ? [] : [{ alarmType, label }]
    ));
    const available = $derived(serverState?.dataAlarmTypes !== undefined && options.length > 0);
    const dirty = $derived(available && (draft.length !== savedTypes.length
        || draft.some(type => !savedTypes.includes(type))));

    function apply(state: BmsModbusServerState) {
        serverState = state;
        draft = [...(state.dataAlarmTypes ?? [])];
    }

    async function load() {
        loading = true;
        error = '';
        notice = '';
        try {
            apply(await getBmsModbusServer());
        } catch (cause) {
            error = cause instanceof Error ? cause.message : 'Unable to load the selected data alarms.';
        } finally {
            loading = false;
        }
    }

    async function save() {
        if (!canConfigure || !dirty || loading || saving) return;
        saving = true;
        error = '';
        notice = '';
        try {
            apply(await updateBmsModbusAlarmMapping([...draft]));
            notice = 'Selected data alarms saved.';
        } catch (cause) {
            error = cause instanceof Error ? cause.message : 'Unable to save the selected data alarms.';
        } finally {
            saving = false;
        }
    }

    onMount(() => { void load(); });
</script>

<section class="panel" data-idle-return-blocked={saving || dirty}>
    <PanelHead icon={Server} title="Selected Data Alarm" text="Shared by the Modbus and IEC 104 servers." />
    <div class="body">
        {#if error}<p class="error" role="alert">{error}</p>{/if}
        {#if notice}<p class="notice" role="status"><Check size={15} />{notice}</p>{/if}
        {#if loading}
            <p class="description">Loading selected data alarms…</p>
        {:else if available}
            <p class="description">A selected alarm can activate Modbus Alarm Active Mask bit 13 and IEC 104 IOA 1102 for the affected string. An empty selection makes the signal unavailable. Sensor/Module Failure has its own signal.</p>
            <fieldset disabled={saving || !canConfigure}>
                <legend>Data alarms</legend>
                <div class="alarm-options">
                    {#each options as alarm (alarm.alarmType)}
                        <label><input type="checkbox" bind:group={draft} value={alarm.alarmType} />{alarm.label}</label>
                    {/each}
                </div>
            </fieldset>
        {:else if !error}
            <p class="description">The connected BMS backend does not provide this alarm mapping.</p>
        {/if}
    </div>
    {#if error && !serverState}
        <footer>
            <button class="secondary" type="button" onclick={load} disabled={loading}><RefreshCw size={15} />Retry</button>
        </footer>
    {:else if available && canConfigure}
        <footer>
            <button class="secondary" type="button" onclick={() => draft = [...savedTypes]} disabled={saving || !dirty}>Cancel changes</button>
            <button class="primary" type="button" onclick={save} disabled={saving || !dirty}>{saving ? 'Saving…' : 'Save alarm mapping'}</button>
        </footer>
    {/if}
</section>

<style>
    .panel { border: 1px solid #e1e7f0; border-radius: 12px; background: #fff; overflow: hidden; }
    .body { padding: 18px 20px; }
    .description { margin: 0; color: #536078; font-size: 13px; line-height: 1.5; }
    .description:has(+ fieldset) { margin-bottom: 16px; }
    .error, .notice { margin: 0 0 13px; padding: 10px 12px; border-radius: 7px; font-size: 13px; }
    .error { border: 1px solid #f3cac6; color: #b42318; background: #fff1f0; }
    .notice { display: flex; gap: 7px; border: 1px solid #cae7d5; color: #28784e; background: #f2fbf5; }
    fieldset { min-width: 0; border: 1px solid #e1e7f0; border-radius: 8px; margin: 0; padding: 12px 15px; }
    legend { padding: 0 6px; color: #31415c; font-size: 13px; font-weight: 600; }
    .alarm-options { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 8px 18px; }
    .alarm-options label { display: flex; align-items: center; gap: 8px; min-height: 30px; color: #33435e; font-size: 13px; }
    input { width: 16px; height: 16px; flex: none; accent-color: #1749ad; }
    footer { display: flex; justify-content: flex-end; gap: 8px; padding: 12px 20px; border-top: 1px solid #edf0f4; }
    button { display: inline-flex; align-items: center; justify-content: center; gap: 7px; min-height: 38px; padding: 0 13px; border: 1px solid transparent; border-radius: 7px; font: inherit; font-size: 13px; cursor: pointer; }
    button:disabled { opacity: .55; cursor: not-allowed; }
    .primary { color: #fff; background: #1749ad; }
    .secondary { border-color: #d7dfeb; color: #43536e; background: #fff; }
    @media (max-width: 600px) {
        .alarm-options { grid-template-columns: minmax(0, 1fr); }
        footer { flex-wrap: wrap; }
    }
</style>
