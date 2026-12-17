<script lang="ts">
    import { onMount } from 'svelte';
    import { RefreshCw, Save } from '@lucide/svelte';
    import {
        ALARM_RECOVERY_MARGINS, getAlarmProcessor, setAlarmProcessorDebugLogging, updateAlarmProcessor,
        type AlarmProcessorSettings, type AlarmProcessorState
    } from '$lib/services/bms-alarm-processor';

    let { mode = 'settings' }: { mode?: 'settings' | 'debug' } = $props();
    let current = $state<AlarmProcessorState | null>(null);
    let draft = $state<AlarmProcessorSettings | null>(null);
    let busy = $state(true);
    let error = $state('');
    let notice = $state('');
    let generation = 0;
    const maxInteger = 2_147_483_647;

    const dirty = $derived(!!current && !!draft &&
        JSON.stringify(settingsOf(current)) !== JSON.stringify(draft));
    const valid = $derived(!!draft && positiveInteger(draft.pollSeconds) && positiveInteger(draft.clearSamples) &&
        ALARM_RECOVERY_MARGINS.every(({ key }) => Number.isFinite(draft?.[key]) && (draft?.[key] ?? -1) >= 0));

    onMount(() => {
        void load();
        return () => { generation++; };
    });

    function positiveInteger(value: number) {
        return Number.isInteger(value) && value >= 1 && value <= maxInteger;
    }

    function settingsOf(state: AlarmProcessorState): AlarmProcessorSettings {
        const { debugLoggingEnabled, applied, running, databaseAvailable, providerCount, ...settings } = state;
        return settings;
    }

    function accept(state: AlarmProcessorState) {
        current = state;
        draft = settingsOf(state);
    }

    function message(cause: unknown) {
        return cause instanceof Error ? cause.message : 'Could not read the alarm processor from the device.';
    }

    async function load() {
        const request = ++generation;
        busy = true;
        error = '';
        notice = '';
        try {
            const state = await getAlarmProcessor();
            if (request === generation) accept(state);
        } catch (cause) {
            if (request !== generation) return;
            current = null;
            error = message(cause);
        } finally {
            if (request === generation) busy = false;
        }
    }

    async function apply(change: () => Promise<AlarmProcessorState>, matches: (state: AlarmProcessorState) => boolean) {
        const request = ++generation;
        busy = true;
        error = '';
        notice = '';
        try {
            let state = await change();
            if (request !== generation) return;
            accept(state);
            for (let check = 0; !state.applied && check < 3; check++) {
                await new Promise(resolve => setTimeout(resolve, 400));
                if (request !== generation) return;
                state = await getAlarmProcessor();
                if (request !== generation) return;
                accept(state);
            }
            if (!matches(state)) {
                error = 'The device returned a different configuration. Review the current values and try again.';
            } else if (!state.applied) {
                notice = 'Saved. The processor has not applied the configuration yet.';
            } else {
                notice = 'Saved and confirmed by the processor.';
            }
        } catch (cause) {
            if (request !== generation) return;
            error = message(cause);
            if (mode === 'debug') current = null;
        } finally {
            if (request === generation) busy = false;
        }
    }

    function save() {
        if (!current || !draft || !dirty || !valid || busy) return;
        const settings = { ...draft };
        void apply(() => updateAlarmProcessor(settings),
            state => JSON.stringify(settingsOf(state)) === JSON.stringify(settings));
    }

    function toggle() {
        if (!current || busy) return;
        const enabled = !current.debugLoggingEnabled;
        void apply(() => setAlarmProcessorDebugLogging(enabled), state => state.debugLoggingEnabled === enabled);
    }
</script>

<section class="processor-panel" aria-label={mode === 'debug' ? 'Monitoring Alarm logging' : 'Alarm Processor settings'}
    data-idle-return-blocked={busy && current !== null || mode === 'settings' && dirty}>
    <header>
        <div>
            <h2>{mode === 'debug' ? 'Monitoring Alarm' : 'Alarm Processor'}</h2>
            <p>{mode === 'debug' ? 'Send alarm evaluation and lifecycle diagnostics to the backend journal.' : 'Recovery settings apply to all battery strings on this device.'}</p>
        </div>
        <div class="actions">
            <button class="secondary" type="button" disabled={busy} onclick={() => void load()}>
                <RefreshCw size={16} /> {current ? 'Reload' : 'Load status'}
            </button>
        </div>
    </header>

    {#if error}<p class="message error" role="alert">{error}</p>{/if}
    {#if notice}<p class="message" role="status">{notice}</p>{/if}
    {#if busy && !current}<p class="muted" role="status">Reading the alarm processor…</p>{/if}

    {#if current}
        <p class="runtime" aria-live="polite">
            <strong>Processor</strong>
            <span>{!current.applied ? 'Configuration pending' : current.running ? 'Running' : current.enabled ? 'Not running' : 'Disabled'}</span>
            {#if current.applied && current.running}
                <span>{current.databaseAvailable ? 'Database available' : 'Database unavailable'}</span>
                <span>{current.providerCount} monitoring {current.providerCount === 1 ? 'source' : 'sources'}</span>
            {/if}
        </p>
    {/if}

    {#if mode === 'debug'}
        {#if current}
            <div class="log-controls">
                <p><strong>Diagnostic logging</strong> <span>{current.applied ? current.debugLoggingEnabled ? 'On' : 'Off' : current.debugLoggingEnabled ? 'Pending on' : 'Pending off'}</span></p>
                <button class="secondary" type="button" disabled={busy} onclick={toggle}>
                    {busy ? 'Applying…' : current.debugLoggingEnabled ? 'Turn off alarm logging' : 'Turn on alarm logging'}
                </button>
            </div>
        {/if}
        <p class="muted">Follow the journal on the device after turning logging on.</p>
        <pre><code>sudo journalctl --namespace=maxiems-edge -u maxiems-edge.service -f -g 'BMS alarm debug'</code></pre>
    {:else if current && draft}
        <form onsubmit={event => { event.preventDefault(); save(); }}>
            <fieldset disabled={busy}>
                <legend>Processing</legend>
                <div class="fields">
                    <label class="enabled"><input type="checkbox" bind:checked={draft.enabled} /> Enable alarm processor</label>
                    <label>Provider poll interval (seconds)<input type="number" min="1" max={maxInteger} step="1" required bind:value={draft.pollSeconds} /></label>
                    <label>Clear samples<input type="number" min="1" max={maxInteger} step="1" required bind:value={draft.clearSamples} /></label>
                </div>
                <p class="muted">Clear samples is the number of valid normal evaluations required to close an alarm. Turning the processor off pauses alarm updates.</p>
            </fieldset>
            <fieldset disabled={busy}>
                <legend>Recovery margins</legend>
                <p class="muted">Set a margin of 0 to clear at the configured trigger threshold. Sensor and module failures use Clear samples only.</p>
                <div class="fields">
                    {#each ALARM_RECOVERY_MARGINS as field (field.key)}
                        <label>{field.label} ({field.unit})<input type="number" min="0" step="any" required bind:value={draft[field.key]} /></label>
                    {/each}
                </div>
            </fieldset>
            <div class="actions save-row">
                <button class="primary" type="submit" disabled={busy || !dirty || !valid}>
                    <Save size={16} /> {busy ? 'Saving…' : 'Save processor settings'}
                </button>
            </div>
        </form>
    {/if}
</section>

<style>
    .processor-panel { min-width: 0; margin-top: 16px; padding: 16px; border: 1px solid #dfe6f0; border-radius: 10px; color: #40516f; background: #fff; }
    header, .log-controls { display: flex; flex-wrap: wrap; justify-content: space-between; align-items: center; gap: 12px; }
    h2 { margin: 0; color: #172b4d; font-size: 19px; font-weight: 500; }
    p { margin: 8px 0; font-size: 13px; line-height: 1.5; }
    .muted, header p { color: #5f6f85; }
    .runtime { display: flex; flex-wrap: wrap; gap: 6px 14px; padding: 10px 12px; background: #f3f7ff; border-radius: 7px; }
    .runtime span, .log-controls span { color: #445a79; }
    fieldset { min-width: 0; margin: 16px 0 0; padding: 12px; border: 1px solid #dfe6f0; border-radius: 7px; }
    legend { padding: 0 5px; color: #31415c; font-size: 14px; font-weight: 600; }
    .fields { display: grid; grid-template-columns: repeat(auto-fit,minmax(min(100%, 220px),1fr)); gap: 12px; }
    label { display: grid; align-content: end; gap: 6px; font-size: 13px; }
    label.enabled { display: flex; align-items: center; }
    input[type=number] { box-sizing: border-box; width: 100%; min-width: 0; height: 39px; padding: 0 10px; border: 1px solid #d7dfeb; border-radius: 7px; color: #273853; background: #fff; font: inherit; }
    .actions { display: flex; gap: 8px; }
    .save-row { justify-content: flex-end; margin-top: 15px; }
    button { display: inline-flex; align-items: center; justify-content: center; gap: 7px; min-height: 38px; padding: 8px 14px; border: 1px solid #cbd8ef; border-radius: 7px; color: #1749ad; background: #fff; font: inherit; font-size: 13px; cursor: pointer; }
    button.primary { border-color: #1749ad; color: #fff; background: #1749ad; }
    button:disabled { opacity: .5; cursor: not-allowed; }
    .message { padding: 9px 11px; border-radius: 7px; background: #f3f7ff; }
    .error { border: 1px solid #f3cac6; color: #b42318; background: #fff1f0; }
    .log-controls span { margin-left: 8px; }
    pre { max-width: 100%; overflow: auto; margin-bottom: 0; padding: 10px; border-radius: 7px; background: #f3f7ff; font-size: 12px; }
</style>
