<script lang="ts">
    import { onMount } from 'svelte';
    import AlarmModuleList from './AlarmModuleList.svelte';
    import { occurrenceModuleIndices } from '$lib/services/bms-alarm-modules';
    import { MAX_STRING_CELLS } from '$lib/services/bms-string-limits';
    import { ChevronLeft, ChevronRight, RefreshCw } from '@lucide/svelte';
    import { clearBmsAlarmHistory, getBmsPrincipal, hasBmsSession, listBmsMonitoringAlarmPage, listBmsStrings, type BatteryString, type BmsAlarmFilters, type BmsAlarmOccurrence } from '$lib/services/bms-api';
    import { ALARM_TYPES, historyRange, historyTime, monitoringLabel } from '$lib/services/bms-monitoring-history';

    const PAGE_SIZE = 50;
    let strings = $state<BatteryString[]>([]), stringKey = $state(''), alarm = $state(''), status = $state(''), cell = $state(''), from = $state(''), to = $state('');
    let alarms = $state<BmsAlarmOccurrence[]>([]), applied = $state<BmsAlarmFilters>({ includeCleared: true }), pageIndex = $state(0);
    let cursors = $state<(string | undefined)[]>([undefined]), nextCursor = $state<string | null>(null);
    let loading = $state(true), loaded = $state(false), error = $state('');
    let generation = 0;
    let mounted = false;
    let isAdmin = $state(false), clearing = $state(false), confirming = $state(false);
    let clearDialog = $state<HTMLDialogElement>();
    let clearError = $state(''), clearNotice = $state('');
    let detailsVersion = $state(0);
    onMount(() => { mounted = true; void initialize(); return () => { mounted = false; generation += 1; }; });
    function message(cause: unknown) { return cause instanceof Error ? cause.message : 'The alarm history request failed.'; }
    function number(value: number | null | undefined, unit?: string | null) {
        if (value == null) return '—';
        const formatted = value.toLocaleString(undefined, { maximumFractionDigits: 3 });
        return unit ? `${formatted} ${unit}` : formatted;
    }
    async function initialize() {
        try {
            if (!hasBmsSession()) throw new Error('Sign in to view alarm history.');
            const [availableStrings, principal] = await Promise.all([
                listBmsStrings(), getBmsPrincipal().catch(() => null)
            ]);
            if (!mounted) return;
            strings = availableStrings;
            isAdmin = principal?.roles.includes('PLATFORM_ADMIN') === true;
            await load({ includeCleared: true }, 0);
        } catch (cause) { error = message(cause); loading = false; }
    }
    async function load(filters: BmsAlarmFilters, index: number, cursor?: string) {
        const request = ++generation;
        loading = true; error = '';
        try {
            const result = await listBmsMonitoringAlarmPage({ ...filters, cursor, limit: PAGE_SIZE });
            if (request !== generation) return;
            alarms = result.alarms; nextCursor = result.nextCursor ?? null; pageIndex = index; applied = { ...filters }; loaded = true;
        } catch (cause) { if (request === generation) { error = message(cause); alarms = []; loaded = false; nextCursor = null; } }
        finally { if (request === generation) loading = false; }
    }
    async function applyFilters() {
        try {
            const cellIndex = cell ? Number(cell) : undefined;
            if (cellIndex !== undefined && (!Number.isInteger(cellIndex) || cellIndex < 1 || cellIndex > MAX_STRING_CELLS)) {
                throw new Error(`Cell must be an integer from 1 through ${MAX_STRING_CELLS}.`);
            }
            cursors = [undefined];
            await load({ includeCleared: true, ...historyRange(from, to), ...(stringKey ? { stringKey } : {}), ...(alarm ? { alarm } : {}), ...(status ? { status } : {}), ...(cellIndex !== undefined ? { cellIndex } : {}) }, 0);
        } catch (cause) { error = message(cause); }
    }
    async function next() {
        if (!nextCursor || loading) return;
        const cursor = nextCursor, index = pageIndex + 1;
        cursors = [...cursors.slice(0, index), cursor];
        await load(applied, index, cursor);
    }
    function showClearConfirmation() {
        if (!isAdmin || loading || clearing) return;
        clearError = '';
        clearNotice = '';
        clearDialog?.showModal();
        confirming = true;
    }
    async function clearHistory() {
        if (!isAdmin || clearing || !clearDialog?.open) return;
        clearing = true;
        clearError = '';
        try {
            const result = await clearBmsAlarmHistory();
            if (!mounted) return;
            clearNotice = `Deleted ${result.deletedCount} closed alarm occurrence${result.deletedCount === 1 ? '' : 's'}, ${result.deletedTransitionCount} transition${result.deletedTransitionCount === 1 ? '' : 's'} and ${result.deletedEmailCount} email record${result.deletedEmailCount === 1 ? '' : 's'} from the database. Measurements and report evidence were retained.`;
            clearDialog?.close();
            cursors = [undefined];
            pageIndex = 0;
            nextCursor = null;
            detailsVersion += 1;
            await load(applied, 0);
        } catch (cause) {
            if (mounted) clearError = message(cause);
        } finally { clearing = false; }
    }
    async function previous() { if (pageIndex && !loading) await load(applied, pageIndex - 1, cursors[pageIndex - 1]); }
</script>

<section class="page" data-idle-return-blocked={clearing || confirming}>
    <header class="page-heading"><div><h2>Alarm History</h2><p>Confirmed occurrences and their saved transitions. Live evaluation is available in Alarm Monitor.</p></div>
        {#if isAdmin}<button class="danger" type="button" disabled={loading || clearing} onclick={showClearConfirmation}>Clear alarm history</button>{/if}
    </header>
    {#if clearNotice}<p class="success" role="status">{clearNotice}</p>{/if}
    {#if isAdmin}
        <dialog bind:this={clearDialog} aria-labelledby="clear-history-title" aria-describedby="clear-history-scope" onclose={() => confirming = false} oncancel={event => { if (clearing) event.preventDefault(); }}>
            <h3 id="clear-history-title">Permanently delete all closed alarm history?</h3>
            <p id="clear-history-scope">This permanently deletes closed alarm occurrences, their transitions and dependent alarm notification/audit records from the database across all battery strings. Current filters do not limit this action.</p>
            <p>Active, clearing and latched alarms are preserved. Measurements and report evidence remain; references to deleted alarms are detached. This action cannot be undone.</p>
            {#if clearError}<p class="error" role="alert">{clearError}</p>{/if}
            <div class="dialog-actions"><button class="secondary" type="button" disabled={clearing} onclick={() => clearDialog?.close()}>Cancel</button><button class="danger confirm-clear" type="button" disabled={clearing} onclick={clearHistory}>{clearing ? 'Deleting…' : 'Permanently delete closed history'}</button></div>
        </dialog>
    {/if}
    <form class="filters" onsubmit={event => { event.preventDefault(); void applyFilters(); }}>
        <label>String<select bind:value={stringKey} disabled={loading}><option value="">All strings</option>{#each strings as item}<option value={item.id}>{item.id}</option>{/each}</select></label>
        <label>Alarm type<select bind:value={alarm} disabled={loading}><option value="">All alarm types</option>{#each ALARM_TYPES as item}<option value={item}>{monitoringLabel(item)}</option>{/each}</select></label>
        <label>Status<select bind:value={status} disabled={loading}><option value="">All statuses</option><option value="ACTIVE">Open (active / clearing)</option><option value="LATCHED">Latched</option><option value="CLEARED">Cleared</option></select></label>
        <label>Cell<input type="number" min="1" max={MAX_STRING_CELLS} step="1" bind:value={cell} placeholder="All cells" disabled={loading} /></label>
        <label>Raised from (UTC+07:00)<input type="datetime-local" bind:value={from} disabled={loading} /></label>
        <label>Raised to (UTC+07:00)<input type="datetime-local" bind:value={to} disabled={loading} /></label>
        <button class="primary" type="submit" disabled={loading}><RefreshCw size={16} />{loading ? 'Loading…' : 'Apply filters'}</button>
    </form>
    {#if error}<p class="error" role="alert">{error}</p>{/if}
    <section class="panel" aria-label="Persisted alarm occurrences">
        {#if loading}<p class="empty">Loading alarm history…</p>{:else if !loaded}<p class="empty">Alarm history is unavailable. Apply filters to retry.</p>{:else if !alarms.length}<p class="empty">No alarm occurrences match these filters.</p>{/if}
        {#key detailsVersion}
        {#each alarms as item (item.id)}
            {@const transitions = [...item.transitions].sort((a, b) =>
                (Date.parse(a.transitionedAt ?? '') || 0) - (Date.parse(b.transitionedAt ?? '') || 0) || a.id - b.id)}
            {@const lastClear = transitions.filter(transition => transition.type === 'CONDITION_CLEARED').at(-1)}
            <article class:condition-active={item.conditionActive}>
                <div class="occurrence-heading"><div><span class="status" class:active={item.conditionActive}>{item.clearedAt ? 'CLEARED' : item.conditionActive ? 'ACTIVE (last saved)' : item.status === 'LATCHED' ? 'LATCHED' : 'CLEARING'}</span><h3>{monitoringLabel(item.alarm)}</h3><span class="subject">{item.stringKey} · {item.cellIndex ? `Cell ${item.cellIndex}` : item.subjectKey} · #{item.id}</span></div><time>{historyTime(item.raisedAt)}</time></div>
                {#if item.alarm === 'SENSOR_MODULE_FAILURE'}<AlarmModuleList indices={occurrenceModuleIndices(item)} />{/if}
                <dl class="summary">
                    <div><dt>Observed at raise</dt><dd>{number(item.triggerObservedValue, item.unit)}</dd></div>
                    <div><dt>Threshold at raise</dt><dd>{number(item.triggerThresholdValue, item.unit)}</dd></div>
                    <div><dt>Threshold at last clear</dt><dd>{number(lastClear?.thresholdValue, item.unit)}</dd></div>
                    <div><dt>Condition cleared</dt><dd>{historyTime(item.conditionClearedAt)}</dd></div>
                    <div><dt>Occurrence closed</dt><dd>{historyTime(item.clearedAt)}</dd></div>
                </dl>
                <details><summary>Details and transitions ({item.transitions.length})</summary>
                    {#if item.alarm === 'SENSOR_MODULE_FAILURE'}
                        <AlarmModuleList indices={item.triggerAffectedCellIndices?.length ? item.triggerAffectedCellIndices : item.cellIndex ? [item.cellIndex] : []} label="Modules at raise" />
                        <AlarmModuleList indices={item.currentAffectedCellIndices} label="Latest affected modules" />
                    {/if}
                    <dl class="facts">
                        {#if item.triggerReferenceKind || item.triggerReferenceValue != null}
                            <div>
                                <dt>Reference at raise</dt>
                                <dd>{number(item.triggerReferenceValue, item.unit)}{#if item.triggerReferenceKind} · {monitoringLabel(item.triggerReferenceKind)}{/if}{#if item.triggerReferenceEventId != null} · Event #{item.triggerReferenceEventId}{/if}{#if item.triggerReferenceSampleId != null} · Sample #{item.triggerReferenceSampleId}{/if}</dd>
                            </div>
                        {/if}
                        <div><dt>Trigger reason</dt><dd>{item.triggerReason ?? '—'}</dd></div><div><dt>Trigger policy version</dt><dd>{item.triggerPolicyVersion ?? '—'}</dd></div><div><dt>Lifecycle policy version</dt><dd>{item.policyVersion}</dd></div><div><dt>Confirmation / clear</dt><dd>{item.raiseSamples} / {item.clearSamples} samples</dd></div><div><dt>Hysteresis</dt><dd>{number(item.hysteresisValue)} {item.hysteresisUnit}</dd></div><div><dt>Measurement time</dt><dd>{historyTime(item.triggerCapturedAt)}</dd></div>{#if item.activeCalibration?.calibrationEventId}<div><dt>Calibration event</dt><dd>#{item.activeCalibration.calibrationEventId}{#if item.activeCalibration.calibrationStageId} · stage #{item.activeCalibration.calibrationStageId}{/if}{#if item.activeCalibration.calibrationProcessId} · process #{item.activeCalibration.calibrationProcessId}{/if}{#if item.activeCalibration.processAttemptNumber != null} · attempt {item.activeCalibration.processAttemptNumber}{/if}</dd></div>{/if}{#if item.acknowledgedAt}<div><dt>Legacy acknowledgement</dt><dd>{historyTime(item.acknowledgedAt)} · {item.acknowledgedBy ?? '—'}</dd></div>{/if}</dl>
                    {#if transitions.length}
                        <ol class="transitions">
                            {#each transitions as transition (transition.id)}
                                <li>
                                    <div><strong>{monitoringLabel(transition.type)}</strong><time>{historyTime(transition.transitionedAt)}</time><span>{transition.actor ?? 'System'}</span></div>
                                    <p>{transition.reason ?? '—'}</p>
                                    {#if item.alarm === 'SENSOR_MODULE_FAILURE'}<AlarmModuleList indices={transition.affectedCellIndices} label="Modules in this transition" />{/if}
                                    {#if transition.observedValue != null || transition.thresholdValue != null}
                                        <small>Observed {number(transition.observedValue, item.unit)} · threshold {number(transition.thresholdValue, item.unit)}</small>
                                    {/if}
                                </li>
                            {/each}
                        </ol>
                    {:else}
                        <p class="note">No transition is available.</p>
                    {/if}
                </details>
            </article>
        {/each}
        {/key}
        <footer><span>Page {pageIndex + 1} · {alarms.length} occurrences · UTC+07:00</span><div><button class="secondary" type="button" disabled={loading || pageIndex === 0} onclick={previous}><ChevronLeft size={16} />Previous</button><button class="secondary" type="button" disabled={loading || !nextCursor} onclick={next}>Next<ChevronRight size={16} /></button></div></footer>
    </section>
</section>

<style>
    @media(min-width:851px){.page .summary{grid-template-columns:repeat(5,minmax(0,1fr))}}
    .page-heading { display: flex; align-items: start; justify-content: space-between; gap: 16px; }
    .page-heading p { margin: 7px 0; color: #718096; font-size: 14px; line-height: 1.5; }
    .danger { display: inline-flex; align-items: center; justify-content: center; flex-shrink: 0; min-height: 38px; padding: 8px 12px; border: 1px solid #efcbc6; border-radius: 7px; color: #b42318; background: #fff5f4; font: inherit; font-size: 13px; cursor: pointer; }
    .danger:focus-visible, .secondary:focus-visible { outline: 2px solid #2452b5; outline-offset: 3px; }
    .confirm-clear { color: #fff; background: #b42318; border-color: #b42318; }
    .success { padding: 11px 13px; border: 1px solid #ccebd8; border-radius: 8px; color: #247746; background: #edf9f1; font-size: 13px; }
    dialog { box-sizing: border-box; width: min(520px, calc(100% - 32px)); padding: 24px; border: 1px solid #dfe6f0; border-radius: 12px; color: #40516f; box-shadow: 0 16px 48px #172b4d33; }
    dialog::backdrop { background: #172b4d66; }
    dialog h3 { margin: 0 0 12px; color: #172b4d; font-size: 19px; }
    dialog p { font-size: 14px; line-height: 1.6; }
    .dialog-actions { display: flex; justify-content: end; flex-wrap: wrap; gap: 10px; margin-top: 20px; }
    @media (max-width: 520px) { .page-heading { flex-direction: column; align-items: stretch; } }

    .page{min-width:0;color:#40516f}header{margin-bottom:16px}h2{margin:0;color:#172b4d;font-size:24px;font-weight:500}.filters{display:flex;flex-wrap:wrap;align-items:end;gap:12px;padding:15px;border:1px solid #dfe6f0;border-radius:10px;background:#fff}label{display:grid;flex:1;min-width:160px;gap:6px;color:#536078;font-size:12px}input,select{height:39px;min-width:0;width:100%;padding:0 9px;border:1px solid #d7dfeb;border-radius:7px;background:#fff;color:#273853;font:inherit}.primary,.secondary{display:inline-flex;flex-shrink:0;align-items:center;justify-content:center;gap:6px;min-height:38px;padding:8px 12px;border:1px solid #cbd8ef;border-radius:7px;background:#fff;color:#1749ad;font:inherit;font-size:13px;cursor:pointer}.primary{background:#1749ad;border-color:#1749ad;color:#fff}button:disabled{opacity:.5;cursor:not-allowed}.panel{overflow:hidden;margin-top:16px;border:1px solid #dfe6f0;border-radius:10px;background:#fff}article{padding:16px;border-left:3px solid transparent}article.condition-active{border-left-color:#dc4d44}article+article{border-top:1px solid #e8edf5}.occurrence-heading{display:flex;justify-content:space-between;gap:14px}.occurrence-heading>div{display:flex;flex-wrap:wrap;align-items:center;gap:8px}.occurrence-heading h3{margin:0;color:#31415c;font-size:15px;font-weight:500}.subject,time{color:#718096;font-size:12px}.subject{flex-basis:100%}.status{padding:3px 6px;border-radius:5px;color:#52705e;background:#edf7f1;font-size:10px;font-weight:600}.status.active{color:#a7372f;background:#fff0ee}.summary,.facts{display:grid;grid-template-columns:repeat(4,minmax(0,1fr));gap:13px;margin:14px 0 0}dt{color:#8792a4;font-size:11px}dd{margin:5px 0 0;overflow-wrap:anywhere;color:#40516f;font-size:13px}.facts{grid-template-columns:repeat(3,minmax(0,1fr));padding-bottom:15px}details{margin-top:14px;border-top:1px solid #edf1f6}summary{padding-top:12px;color:#1749ad;font-size:13px;cursor:pointer}.transitions{margin:0;padding:0;list-style:none;border:1px solid #e4eaf3;border-radius:7px}.transitions li{padding:11px}.transitions li+li{border-top:1px solid #edf1f6}.transitions li>div{display:flex;flex-wrap:wrap;gap:10px}.transitions strong{color:#40516f;font-size:12px;font-weight:600}.transitions span,.transitions p,.transitions small{color:#718096;font-size:12px}.transitions p{margin:6px 0}.empty{padding:40px 20px;text-align:center;color:#718096;font-size:14px}.error{padding:11px 13px;border:1px solid #f3cac6;border-radius:8px;color:#b42318;background:#fff1f0;font-size:13px}.note{color:#718096;font-size:12px}footer{display:flex;align-items:center;justify-content:space-between;gap:12px;padding:13px 15px;border-top:1px solid #e8edf5;color:#718096;font-size:12px}footer>div{display:flex;gap:7px}@media(max-width:850px){.summary,.facts{grid-template-columns:repeat(2,minmax(0,1fr))}}@media(max-width:520px){.filters{align-items:stretch;flex-direction:column}label{min-width:0;width:100%}.occurrence-heading{flex-direction:column}footer{align-items:stretch;flex-direction:column}footer>div{justify-content:space-between}.facts{grid-template-columns:1fr}}
</style>
