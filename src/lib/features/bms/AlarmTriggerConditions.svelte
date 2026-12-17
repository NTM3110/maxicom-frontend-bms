<script lang="ts">
    import { onMount } from 'svelte';
    import { RefreshCw, Save, SlidersHorizontal } from '@lucide/svelte';
    import BmsChangeHistory from './BmsChangeHistory.svelte';
    import { hasBmsSession, listBmsStrings, type BatteryString } from '$lib/services/bms-api';
    import { getAlarmPolicy, saveAlarmPolicy, historyTime, type AlarmPolicy, type AlarmPolicyValues } from '$lib/services/bms-monitoring-history';

    type Field = { key: keyof AlarmPolicyValues; label: string; unit: string; min: number; max?: number; factor?: number; step: number };
    type Group = { bit: string; title: string; help: string; fields: Field[] };
    const groups: Group[] = [
        { bit: '0', title: 'Low cell voltage', help: 'Deviation below the average of fresh, valid cells.', fields: [{ key: 'lowCellDeviationFraction', label: 'Below average', unit: '%', min: 0, max: 99.99, factor: 100, step: 0.1 }] },
        { bit: '1', title: 'High cell voltage', help: 'Deviation above the average of fresh, valid cells.', fields: [{ key: 'highCellDeviationFraction', label: 'Above average', unit: '%', min: 0, max: 99.99, factor: 100, step: 0.1 }] },
        { bit: '2 / 3', title: 'Battery voltage', help: 'Low voltage must be lower than high voltage.', fields: [
            { key: 'batteryVoltageLowV', label: 'Low voltage', unit: 'V', min: 0, step: 0.1 },
            { key: 'batteryVoltageHighV', label: 'High voltage', unit: 'V', min: 0, step: 0.1 }] },
        { bit: '4', title: 'Cell resistance', help: 'Uses the approved resistance reading for the same cell. When the string has no usable approved resistance data, it uses the average of at least two fresh, valid cell readings in that string.', fields: [{ key: 'resistanceBaselineMultiplier', label: 'Reference multiplier', unit: '×', min: 1, step: 0.01 }] },
        { bit: '5', title: 'Cell temperature', help: 'Either difference can trigger the condition.', fields: [
            { key: 'cellTemperatureAboveAverageC', label: 'Above cell average', unit: '°C', min: 0, step: 0.1 },
            { key: 'cellTemperatureAboveAmbientC', label: 'Above ambient', unit: '°C', min: 0, step: 0.1 }] },
        { bit: '6', title: 'Float charge overcurrent', help: 'Applies in Float with valid current and a Float reference from the latest approved test.', fields: [{ key: 'floatCurrentBaselineMultiplier', label: 'Float baseline multiplier', unit: '×', min: 0, step: 0.1 }] },
        { bit: '7', title: 'Charge overcurrent', help: 'Applies during charging / Float. An explicit calibration current limit takes priority.', fields: [{ key: 'chargeOvercurrentCapacityFraction', label: 'Rated capacity fraction', unit: 'C', min: 0, max: 1, step: 0.01 }] },
        { bit: '8', title: 'Low SoC', help: 'Uses the calculated string SoC.', fields: [{ key: 'lowSocPct', label: 'Below', unit: '%', min: 0, max: 100, step: 0.1 }] },
        { bit: '9', title: 'High ambient temperature', help: 'Uses a fresh, valid ambient measurement.', fields: [{ key: 'highAmbientTemperatureC', label: 'Above', unit: '°C', min: 0, step: 0.1 }] },
        { bit: '10', title: 'Midpoint voltage', help: 'Absolute difference between midpoint (Left) and half of battery voltage.', fields: [{ key: 'midpointImbalanceV', label: 'Maximum difference', unit: 'V', min: 0, step: 0.1 }] }
    ];

    let strings = $state<BatteryString[]>([]);
    let stringKey = $state('');
    let current = $state<AlarmPolicy | null>(null);
    let values = $state<AlarmPolicyValues | null>(null);
    let mode = $state<AlarmPolicy['mode']>('DEFAULT');
    let loading = $state(true), saving = $state(false), error = $state(''), notice = $state('');
    let changeHistoryRefresh = $state(0);
    let generation = 0;
    const editable = $derived(current?.editable === true && !loading && !saving);
    const dirty = $derived(!!current && !!values && (current.mode !== mode || JSON.stringify(current.policy) !== JSON.stringify(values)));
    const errors = $derived.by(() => {
        const result: Partial<Record<keyof AlarmPolicyValues, string>> = {};
        if (!values || mode === 'DEFAULT') return result;
        for (const field of groups.flatMap(group => group.fields)) {
            const value = values[field.key] * (field.factor ?? 1);
            if (!Number.isFinite(value) || value < field.min || (field.max !== undefined && value > field.max)) result[field.key] = field.max === undefined ? `Enter a value of at least ${field.min} ${field.unit}.` : `Enter ${field.min}–${field.max} ${field.unit}.`;
        }
        if (values.batteryVoltageLowV >= values.batteryVoltageHighV) result.batteryVoltageHighV = 'High voltage must be greater than low voltage.';
        return result;
    });

    onMount(() => {
        void initialize();
        return () => { generation += 1; };
    });
    function message(cause: unknown) { return cause instanceof Error ? cause.message : 'The alarm policy request failed.'; }
    function apply(response: AlarmPolicy) { current = response; values = { ...response.policy }; mode = response.mode; }
    async function initialize() {
        try {
            if (!hasBmsSession()) throw new Error('Sign in to load alarm trigger conditions.');
            strings = await listBmsStrings();
            stringKey = strings[0]?.id ?? '';
            if (stringKey) await load();
        } catch (cause) { error = message(cause); }
        finally { loading = false; }
    }
    async function load() {
        const request = ++generation, selected = stringKey;
        current = null; values = null; loading = true; error = ''; notice = '';
        try {
            const result = await getAlarmPolicy(selected);
            if (request === generation && selected === stringKey) apply(result);
        } catch (cause) { if (request === generation) error = message(cause); }
        finally { if (request === generation) loading = false; }
    }
    function setValue(field: Field, event: Event) {
        if (!values) return;
        values = { ...values, [field.key]: (event.currentTarget as HTMLInputElement).valueAsNumber / (field.factor ?? 1) };
        notice = '';
    }
    async function save() {
        if (!current || !values || !editable || Object.keys(errors).length) return;
        const selected = stringKey, request = ++generation;
        saving = true; error = ''; notice = '';
        try {
            await saveAlarmPolicy({ stringKey: selected, expectedVersion: current.version, mode, policy: { ...values } });
            if (request === generation) changeHistoryRefresh++;
            const readback = await getAlarmPolicy(selected);
            if (request === generation) { apply(readback); notice = 'Alarm policy saved and read back from the device.'; }
        } catch (cause) {
            if (request !== generation) return;
            error = message(cause);
            if (error.includes('ALARM_POLICY_VERSION_CONFLICT')) {
                try {
                    const refreshed = await getAlarmPolicy(selected);
                    if (request === generation) { apply(refreshed); error = 'The policy changed on the device. The current version is shown; review it before saving again.'; }
                } catch (readError) {
                    if (request === generation) { current = null; values = null; error += ` Readback failed: ${message(readError)}`; }
                }
            }
        } finally { if (request === generation) saving = false; }
    }
</script>

<section class="page" data-idle-return-blocked={saving || dirty}>
    <header class="page-head"><div><h2><SlidersHorizontal size={23} />Trigger Conditions</h2><p>One alarm policy per battery string. Changes are applied by the device.</p></div></header>
    <div class="toolbar">
        <label>String<select bind:value={stringKey} onchange={() => void load()} disabled={loading || saving || !strings.length}>{#if !strings.length}<option value="">No strings available</option>{/if}{#each strings as item}<option value={item.id}>{item.id}</option>{/each}</select></label>
        {#if current}<label>Policy mode<select bind:value={mode} disabled={!editable}><option value="DEFAULT">Device defaults</option><option value="CUSTOM">Custom</option></select></label><span>Version {current.version} · {current.mode}</span>{/if}
        <button type="button" class="secondary" disabled={loading || saving || !stringKey} onclick={() => void load()}><RefreshCw size={16} />Reload</button>
    </div>
    {#if current}
        <div class="policy-actions">
            <div class="policy-action-row">
                <span>{current.updatedAt ? `Updated ${historyTime(current.updatedAt)}${current.updatedBy ? ` · ${current.updatedBy}` : ''}` : 'Device default policy'}</span>
                <button class="primary" type="button" disabled={!editable || !dirty || !!Object.keys(errors).length} onclick={save}>
                    <Save size={16} />{saving ? 'Saving…' : 'Save policy'}
                </button>
            </div>
            {#if error}<p class="message error" role="alert">{error}</p>{/if}
            {#if notice}<p class="message success" role="status">{notice}</p>{/if}
        </div>
    {:else if error}
        <p class="message error" role="alert">{error}</p>
    {/if}
    {#if loading}<p class="empty">Loading trigger conditions…</p>
    {:else if !strings.length}<p class="empty">Configure a battery string first.</p>
    {:else if current && values}
        {#if !current.editable}<p class="message">Read only. Administrator permission is required to save a policy.</p>{/if}
        {#if mode === 'DEFAULT'}<p class="message">Saving Device defaults restores the device's default policy. The saved values are shown below; readback updates them after saving.</p>{/if}
        <div class="groups">
            {#each groups as group}
                <section class="condition"><header><span class="bit">Bit {group.bit}</span><h3>{group.title}</h3></header><p>{group.help}</p><div class="fields">
                    {#each group.fields as field}
                        <label>{field.label} ({field.unit})<input type="number" min={field.min} max={field.max} step={field.step} value={values[field.key] * (field.factor ?? 1)} oninput={event => setValue(field, event)} disabled={!editable || mode === 'DEFAULT'} aria-invalid={!!errors[field.key]} />{#if errors[field.key]}<small class="field-error">{errors[field.key]}</small>{/if}</label>
                    {/each}
                </div></section>
            {/each}
            <section class="condition automatic"><header><span class="bit">Bit 11</span><h3>Sensor / module failure</h3></header><p>Automatic quality, freshness and coverage checks. There is no numeric threshold to configure.</p></section>
        </div>
        <div class="change-history"><BmsChangeHistory scope={{ kind: 'alarm', stringKey }} refresh={changeHistoryRefresh} /></div>
    {/if}
</section>

<style>
    .change-history{margin-top:15px}
    .policy-actions { position: sticky; top: 0; z-index: 1; margin-top: 12px; padding: 10px 15px; border: 1px solid #dfe6f0; border-radius: 10px; background: #fff; }
    .policy-action-row { display: flex; align-items: center; justify-content: space-between; gap: 12px; }
    .policy-action-row span { color: #718096; font-size: 12px; overflow-wrap: anywhere; }
    .policy-actions .message { margin: 8px 0 0; }
    .page{min-width:0;color:#40516f}.page-head{margin-bottom:16px}.page-head h2{display:flex;align-items:center;gap:9px;margin:0;color:#172b4d;font-size:24px;font-weight:500}.page-head p{margin:7px 0;color:#718096;font-size:14px}.toolbar{display:flex;flex-wrap:wrap;align-items:end;gap:14px;padding:15px;border:1px solid #dfe6f0;border-radius:10px;background:#fff}.toolbar>span{align-self:center;color:#718096;font-size:12px}.toolbar button{margin-left:auto}label{display:grid;gap:6px;color:#536078;font-size:13px}input,select{height:39px;min-width:0;width:100%;padding:0 10px;border:1px solid #d7dfeb;border-radius:7px;background:#fff;color:#273853;font:inherit}input:disabled,select:disabled{background:#f4f6fa;color:#67758c}input[aria-invalid=true]{border-color:#c94c42}.groups{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:12px;margin-top:16px}.condition{padding:16px;border:1px solid #dfe6f0;border-radius:10px;background:#fff}.condition header{display:flex;align-items:center;gap:9px}.condition h3{margin:0;color:#31415c;font-size:15px;font-weight:600}.bit{flex-shrink:0;padding:4px 6px;border-radius:5px;background:#edf3ff;color:#1749ad;font-size:11px}.condition p{min-height:34px;margin:9px 0 13px;color:#718096;font-size:12px;line-height:1.5}.fields{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:12px}.fields>label:only-child{grid-column:1/-1}.automatic{background:#f7f9fc}.automatic p{min-height:0;margin-bottom:0}.message{padding:11px 13px;border:1px solid #dae3f0;border-radius:8px;background:#f3f7ff;font-size:13px;line-height:1.5}.error{border-color:#f3cac6;color:#b42318;background:#fff1f0}.success{border-color:#cae7d5;color:#28784e;background:#f2fbf5}.field-error{color:#b42318}.empty{padding:50px 20px;text-align:center;color:#718096}.primary,.secondary{display:inline-flex;flex-shrink:0;align-items:center;justify-content:center;gap:7px;min-height:38px;padding:8px 14px;border:1px solid #cbd8ef;border-radius:7px;background:#fff;color:#1749ad;font:inherit;font-size:13px;cursor:pointer}.primary{background:#1749ad;border-color:#1749ad;color:#fff}button:disabled{opacity:.5;cursor:not-allowed}@media(max-width:800px){.groups{grid-template-columns:1fr}}@media(max-width:480px){.toolbar{align-items:stretch;flex-direction:column}.toolbar button{margin:0}.fields{grid-template-columns:1fr}.policy-action-row{flex-wrap:wrap}}
</style>
