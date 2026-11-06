<script lang="ts">
    import { BellRing, History, Mail, SlidersHorizontal, TableProperties } from '@lucide/svelte';
    import AlarmMonitorPage from './AlarmMonitorPage.svelte';
    import EmailAlertsPage from './EmailAlertsPage.svelte';
    import AlarmTriggerConditions from './AlarmTriggerConditions.svelte';
    import AlarmHistoryPage from './AlarmHistoryPage.svelte';
    import MeasurementHistoryPage from './MeasurementHistoryPage.svelte';

    let { initialStringKey = '' }: { initialStringKey?: string } = $props();
    let activeTab = $state<'monitor' | 'conditions' | 'history' | 'measurements' | 'email'>('monitor');
</script>

<section class="workspace">
    <nav class="tabs" aria-label="Alerts workspace">
        <button type="button" aria-pressed={activeTab === 'monitor'} class:active={activeTab === 'monitor'} onclick={() => activeTab = 'monitor'}><BellRing size={17} />Alarm Monitor</button>
        <button type="button" aria-pressed={activeTab === 'conditions'} class:active={activeTab === 'conditions'} onclick={() => activeTab = 'conditions'}><SlidersHorizontal size={17} />Trigger Conditions</button>
        <button type="button" aria-pressed={activeTab === 'history'} class:active={activeTab === 'history'} onclick={() => activeTab = 'history'}><History size={17} />Alarm History</button>
        <button type="button" aria-pressed={activeTab === 'measurements'} class:active={activeTab === 'measurements'} onclick={() => activeTab = 'measurements'}><TableProperties size={17} />Measurement History</button>
        <button type="button" aria-pressed={activeTab === 'email'} class:active={activeTab === 'email'} onclick={() => activeTab = 'email'}><Mail size={17} />Email Alerts</button>
    </nav>
    {#if activeTab === 'monitor'}
        <AlarmMonitorPage {initialStringKey} />
    {:else if activeTab === 'conditions'}
        <AlarmTriggerConditions />
    {:else if activeTab === 'history'}
        <AlarmHistoryPage />
    {:else if activeTab === 'measurements'}
        <MeasurementHistoryPage />
    {:else}
        <EmailAlertsPage />
    {/if}
</section>

<style>
    .workspace{min-width:0}.tabs{display:flex;gap:4px;overflow-x:auto;margin-bottom:20px;padding:4px;border:1px solid #e1e7f0;border-radius:10px;background:#fff}.tabs button{display:inline-flex;flex-shrink:0;align-items:center;justify-content:center;gap:7px;min-height:38px;padding:0 15px;border:0;border-radius:7px;color:#67758c;background:transparent;cursor:pointer;font:inherit;font-size:14px;white-space:nowrap}.tabs button.active{color:#1749ad;background:#edf3ff;font-weight:500}@media(max-width:480px){.tabs button{padding:0 10px}}
</style>
