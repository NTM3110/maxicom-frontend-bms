<script lang="ts">
    import { onMount } from 'svelte';
    import { HardDrive, Save } from '@lucide/svelte';
    import { getGpioStatus, hasBmsSession, saveGpioStatus, switchGpioMode, type GpioStatus } from '$lib/services/bms-api';
    import PanelHead from './MaintenancePanelHead.svelte';
    import GpioCard from './GpioCard.svelte';

    let gpio = $state<GpioStatus | null>(null);
    let mode = $state<'GPIO' | 'UART3'>('GPIO');
    let first = $state(1);
    let second = $state(1);
    let busy = $state(false);
    let error = $state('');
    let notice = $state('');

    function applyReadback(value: GpioStatus) {
        gpio = value;
        if (value.activeMode === 'GPIO' || value.activeMode === 'UART3') mode = value.activeMode;
        first = value.strings?.['1']?.alarmValue ?? first;
        second = value.strings?.['2']?.alarmValue ?? second;
    }

    async function request(operation: () => Promise<GpioStatus>, success?: string) {
        if (busy || !hasBmsSession()) return;
        busy = true;
        error = '';
        notice = '';
        try {
            const result = await operation();
            applyReadback(result);
            if (success && !result.confirmed) {
                const owners = result.busyResources?.map(resource => resource.processName).join(', ');
                error = [result.message ?? 'Hardware readback did not confirm the change.', owners].filter(Boolean).join(' ');
            } else if (success) {
                notice = success;
            }
        } catch (cause) {
            error = cause instanceof Error ? cause.message : 'GPIO request failed.';
        } finally {
            busy = false;
        }
    }

    function applyMode() {
        const requested = mode;
        if (!confirm(`Switch the shared GPIO/UART3 pins to ${requested}?`)) return;
        void request(() => switchGpioMode(requested), 'Mode confirmed by hardware readback.');
    }

    onMount(() => { void request(getGpioStatus); });
</script>

<section class="panel" data-idle-return-blocked={busy || (!!gpio && (
    mode !== gpio.activeMode || first !== (gpio.strings?.['1']?.alarmValue ?? 1)
    || second !== (gpio.strings?.['2']?.alarmValue ?? 1)))}>
    <PanelHead icon={HardDrive} title="GPIO Alarm / UART3" text="IO0 (GPIO33) and IO1 (GPIO32) share pins with UART3." />
    <div class="body">
        {#if error}<p role="alert" class="error">{error}</p>{/if}
        {#if notice}<p role="status">{notice}</p>{/if}
        <div class="mode-row">
            <div>
                <strong>Active mode {gpio?.activeMode ?? 'Unavailable'}</strong>
                <small>Readback {gpio?.checkedAt ? new Date(gpio.checkedAt).toLocaleString() : 'pending'}</small>
            </div>
            <label>Requested mode
                <select bind:value={mode} disabled={busy || !gpio}>
                    <option value="GPIO">GPIO alarm</option>
                    <option value="UART3">UART3 serial</option>
                </select>
            </label>
            <button type="button" disabled={busy || !gpio || gpio.activeMode === mode} onclick={applyMode}>Apply mode</button>
        </div>
        <div class="gpio-grid">
            <GpioCard title="String 1" hardware="IO0 / gpio33" bind:alarmValue={first} state={gpio?.strings?.['1']} disabled={busy || gpio?.activeMode !== 'GPIO'} />
            <GpioCard title="String 2" hardware="IO1 / gpio32" bind:alarmValue={second} state={gpio?.strings?.['2']} disabled={busy || gpio?.activeMode !== 'GPIO'} />
        </div>
    </div>
    <footer>
        <button type="button" onclick={() => request(getGpioStatus)} disabled={busy}>Refresh status</button>
        <button type="button" class="primary" disabled={busy || gpio?.activeMode !== 'GPIO'}
            onclick={() => request(() => saveGpioStatus(first, second, 'output', 'output'), 'GPIO polarity saved.')}>
            <Save size={16} /> Save GPIO settings
        </button>
    </footer>
</section>

<style>
    .panel { border: 1px solid #e1e7f0; border-radius: 11px; background: #fff; overflow: hidden; }
    .body { padding: 18px; }
    .mode-row { display: flex; flex-wrap: wrap; align-items: end; gap: 16px; }
    .mode-row div, label { display: grid; gap: 6px; }
    small, label { color: #536078; font-size: 13px; }
    select, button { min-height: 38px; padding: 0 12px; border: 1px solid #d7dfeb; border-radius: 7px; background: #fff; color: #40516f; font: inherit; }
    button { display: inline-flex; align-items: center; gap: 6px; cursor: pointer; }
    button:disabled { opacity: .55; cursor: default; }
    .primary { background: #1749ad; color: #fff; }
    .gpio-grid { display: grid; grid-template-columns: repeat(auto-fit, minmax(min(240px, 100%), 1fr)); gap: 13px; margin-top: 14px; }
    footer { display: flex; justify-content: flex-end; gap: 8px; border-top: 1px solid #edf0f4; padding: 12px 18px; }
    .error { color: #a1372f; }
</style>
