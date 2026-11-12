<script lang="ts">
    import { BellRing, CircleHelp, HardDrive, History, Mail, SlidersHorizontal, TableProperties } from '@lucide/svelte';
    import GpioAlarmPanel from './GpioAlarmPanel.svelte';
    import AlarmMonitorPage from './AlarmMonitorPage.svelte';
    import EmailAlertsPage from './EmailAlertsPage.svelte';
    import AlarmTriggerConditions from './AlarmTriggerConditions.svelte';
    import AlarmHistoryPage from './AlarmHistoryPage.svelte';
    import MeasurementHistoryPage from './MeasurementHistoryPage.svelte';

    let { initialStringKey = '', canConfigure = true }: { initialStringKey?: string; canConfigure?: boolean } = $props();
    let activeTab = $state<'monitor' | 'conditions' | 'history' | 'measurements' | 'email' | 'gpio'>('monitor');
    let alarmGuide: HTMLDialogElement;

    const alarmGuideRows = [
        ['Low cell voltage', 'A cell voltage is below the configured deviation from the average of valid cells.'],
        ['High cell voltage', 'A cell voltage is above the configured deviation from the average of valid cells.'],
        ['Battery voltage low', 'The string voltage is below its configured lower limit.'],
        ['Battery voltage high', 'The string voltage is above its configured upper limit.'],
        ['Cell resistance', 'A cell’s internal resistance exceeds its applicable reference limit.'],
        ['Cell temperature', 'A cell is hotter than the cell average or the ambient temperature by the configured amount.'],
        ['Float charge overcurrent', 'Charging current in Float exceeds the limit derived from the Float reference.'],
        ['Charge overcurrent', 'Charging current exceeds the applied charging limit.'],
        ['Low SoC', 'The string’s calculated state of charge is below the configured limit.'],
        ['High ambient temperature', 'The measured ambient temperature exceeds the configured limit.'],
        ['Midpoint voltage', 'The measured midpoint differs from half of the string voltage by more than the configured limit.'],
        ['Sensor / module failure', 'A measuring sensor or module has a communication or data quality fault.']
    ];

</script>

<section class="workspace">
    <nav class="tabs" aria-label="Alarm workspace">
        <button type="button" aria-pressed={activeTab === 'monitor'} class:active={activeTab === 'monitor'} onclick={() => activeTab = 'monitor'}><BellRing size={17} />Alarm Monitor</button>
        {#if canConfigure}<button type="button" aria-pressed={activeTab === 'conditions'} class:active={activeTab === 'conditions'} onclick={() => activeTab = 'conditions'}><SlidersHorizontal size={17} />Trigger Conditions</button>{/if}
        <button type="button" aria-pressed={activeTab === 'history'} class:active={activeTab === 'history'} onclick={() => activeTab = 'history'}><History size={17} />Alarm History</button>
        <button type="button" aria-pressed={activeTab === 'measurements'} class:active={activeTab === 'measurements'} onclick={() => activeTab = 'measurements'}><TableProperties size={17} />Measurement History</button>
        {#if canConfigure}<button type="button" aria-pressed={activeTab === 'email'} class:active={activeTab === 'email'} onclick={() => activeTab = 'email'}><Mail size={17} />Email Alerts</button>{/if}
        {#if canConfigure}<button type="button" aria-pressed={activeTab === 'gpio'} class:active={activeTab === 'gpio'} onclick={() => activeTab = 'gpio'}><HardDrive size={17} />GPIO Alarm</button>{/if}
        <button type="button" class="guide-button" onclick={() => alarmGuide.showModal()}><CircleHelp size={17} />Alarm guide</button>
    </nav>
    <dialog bind:this={alarmGuide} class="alarm-guide" aria-labelledby="alarm-guide-title">
        <header>
            <h2 id="alarm-guide-title">Alarm guide</h2>
            <button type="button" onclick={() => alarmGuide.close()}>Close</button>
        </header>
        <p>Cell alarms show the affected cell number when available. An unavailable evaluation means BMS lacks the data or reference needed to assess the condition.</p>
        <dl>
            {#each alarmGuideRows as [name, description] (name)}
                <div><dt>{name}</dt><dd>{description}</dd></div>
            {/each}
        </dl>
    </dialog>
    {#if activeTab === 'monitor'}
        <AlarmMonitorPage {initialStringKey} />
    {:else if activeTab === 'conditions'}
        <AlarmTriggerConditions />
    {:else if activeTab === 'history'}
        <AlarmHistoryPage />
    {:else if activeTab === 'measurements'}
        <MeasurementHistoryPage />
    {:else if activeTab === 'gpio'}
        <GpioAlarmPanel />
    {:else}
        <EmailAlertsPage />
    {/if}
</section>

<style>
    .workspace{min-width:0}.tabs{display:flex;gap:4px;overflow-x:auto;margin-bottom:20px;padding:4px;border:1px solid #e1e7f0;border-radius:10px;background:#fff}.tabs button{display:inline-flex;flex-shrink:0;align-items:center;justify-content:center;gap:7px;min-height:38px;padding:0 15px;border:0;border-radius:7px;color:#67758c;background:transparent;cursor:pointer;font:inherit;font-size:14px;white-space:nowrap}.tabs button.active{color:#1749ad;background:#edf3ff;font-weight:500}@media(max-width:480px){.tabs button{padding:0 10px}}
    .tabs .guide-button{margin-left:auto}
    .alarm-guide{width:min(640px,calc(100% - 32px));max-height:85vh;padding:24px;border:1px solid #e1e7f0;border-radius:12px;color:#263858;background:#fff;box-shadow:0 18px 44px #172e542c}
    .alarm-guide::backdrop{background:#172e5460}
    .alarm-guide header{display:flex;align-items:center;justify-content:space-between;gap:16px}
    .alarm-guide h2{margin:0;font-size:22px}
    .alarm-guide button{padding:6px 12px;border:1px solid #d8e2f0;border-radius:6px;background:#fff;color:#294574;cursor:pointer}
    .alarm-guide p,.alarm-guide dd{color:#52657d;line-height:1.5}
    .alarm-guide dl{margin:0}
    .alarm-guide dl div{padding:9px 0;border-top:1px solid #e8edf5}
    .alarm-guide dt{font-weight:600}
    .alarm-guide dd{margin:2px 0 0}
</style>
