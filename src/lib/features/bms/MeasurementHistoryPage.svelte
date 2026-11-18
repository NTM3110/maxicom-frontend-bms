<script lang="ts">
    import { onMount } from 'svelte';
    import { ArrowLeft, ChevronLeft, ChevronRight, Download, Eye, RefreshCw } from '@lucide/svelte';
    import { hasBmsSession, listBmsStrings, type BatteryString } from '$lib/services/bms-api';
    import { downloadMeasurementHistory, getMeasurementHistory, historyRange, historyTime, listMeasurementHistory,
        MEASUREMENT_FIELDS, MEASUREMENT_QUALITIES, MEASUREMENT_REASONS, USED_CONFIG_FIELDS, monitoringLabel,
        type MeasurementDetail, type MeasurementFilters, type MeasurementRecord } from '$lib/services/bms-monitoring-history';

    let { initialStringKey = '' }: { initialStringKey?: string } = $props();
    const PAGE_SIZE = 50;
    let strings = $state<BatteryString[]>([]), stringKey = $state(''), from = $state(''), to = $state(''), reason = $state(''), quality = $state('');
    let records = $state<MeasurementRecord[]>([]), applied = $state<MeasurementFilters>({});
    let cursors = $state<(string | undefined)[]>([undefined]), pageIndex = $state(0), nextCursor = $state<string | null>(null);
    let loading = $state(true), exporting = $state(false), detailLoading = $state(false), error = $state(''), detailError = $state('');
    let detail = $state<MeasurementDetail | null>(null), selectedId = $state<number | null>(null), loaded = $state(false);
    let generation = 0, detailGeneration = 0;

    onMount(() => { void initialize(); return () => { generation += 1; detailGeneration += 1; }; });
    function message(cause: unknown) { return cause instanceof Error ? cause.message : 'The measurement history request failed.'; }
    function number(value: number | null, digits = 2) { return value === null ? '—' : value.toFixed(digits); }
    async function initialize() {
        try {
            if (!hasBmsSession()) throw new Error('Sign in to view measurement history.');
            strings = await listBmsStrings();
            stringKey = initialStringKey;
            await load(initialStringKey ? { stringKey: initialStringKey } : {}, 0);
        } catch (cause) { error = message(cause); loading = false; }
    }
    async function load(filters: MeasurementFilters, index: number, cursor?: string) {
        const request = ++generation;
        loading = true; error = ''; closeDetail();
        try {
            const page = await listMeasurementHistory({ ...filters, cursor, limit: PAGE_SIZE });
            if (request !== generation) return;
            records = page.records; nextCursor = page.nextCursor; applied = { ...filters }; pageIndex = index; loaded = true;
        } catch (cause) { if (request === generation) { error = message(cause); loaded = false; records = []; nextCursor = null; } }
        finally { if (request === generation) loading = false; }
    }
    async function applyFilters() {
        try {
            const filters: MeasurementFilters = { ...historyRange(from, to), ...(stringKey ? { stringKey } : {}), ...(reason ? { reason } : {}), ...(quality ? { quality } : {}) };
            cursors = [undefined];
            await load(filters, 0);
        } catch (cause) { error = message(cause); }
    }
    async function next() {
        if (!nextCursor || loading) return;
        const cursor = nextCursor, index = pageIndex + 1;
        cursors = [...cursors.slice(0, index), cursor];
        await load(applied, index, cursor);
    }
    async function previous() { if (pageIndex && !loading) await load(applied, pageIndex - 1, cursors[pageIndex - 1]); }
    async function showDetail(id: number) {
        const request = ++detailGeneration;
        selectedId = id; detail = null; detailLoading = true; detailError = '';
        try { const result = await getMeasurementHistory(id); if (request === detailGeneration) detail = result; }
        catch (cause) { if (request === detailGeneration) detailError = message(cause); }
        finally { if (request === detailGeneration) detailLoading = false; }
    }
    function closeDetail() { detailGeneration += 1; selectedId = null; detail = null; detailLoading = false; detailError = ''; }
    async function exportCsv() {
        if (!loaded || exporting) return;
        exporting = true; error = '';
        try { await downloadMeasurementHistory(applied); }
        catch (cause) { error = message(cause); }
        finally { exporting = false; }
    }
</script>

<section class="page">
    <header class="page-head"><div><h2>Measurement History</h2><p>Saved measurements selected by section 14, with the actual measurement time and reason.</p></div><button class="secondary" type="button" disabled={loading || exporting || !loaded} onclick={exportCsv}><Download size={16} />{exporting ? 'Exporting…' : 'Export filtered CSV'}</button></header>
    <form class="filters" onsubmit={event => { event.preventDefault(); void applyFilters(); }}>
        <label>String<select bind:value={stringKey} disabled={loading}><option value="">All strings</option>{#each strings as item}<option value={item.id}>{item.id}</option>{/each}</select></label>
        <label>From (UTC+07:00)<input type="datetime-local" bind:value={from} disabled={loading} /></label>
        <label>To (UTC+07:00)<input type="datetime-local" bind:value={to} disabled={loading} /></label>
        <label>Reason<select bind:value={reason} disabled={loading}><option value="">All reasons</option>{#each MEASUREMENT_REASONS as item}<option value={item}>{monitoringLabel(item)}</option>{/each}</select></label>
        <label>Quality<select bind:value={quality} disabled={loading}><option value="">All qualities</option>{#each MEASUREMENT_QUALITIES as item}<option value={item}>{monitoringLabel(item)}</option>{/each}</select></label>
        <button type="submit" class="primary" disabled={loading}><RefreshCw size={16} />{loading ? 'Loading…' : 'Apply filters'}</button>
    </form>
    {#if error}<p class="message error" role="alert">{error}</p>{/if}
    <p class="note">SoC and remaining discharge time are eligible while fresh, valid current indicates discharge. This is inferred from current, rather than a physical charger switch. Missing values are shown as —. Times use UTC+07:00.</p>

    {#if selectedId !== null}
        <section class="detail panel" aria-label={`Measurement ${selectedId} details`}>
            <header><button type="button" class="secondary" onclick={closeDetail}><ArrowLeft size={16} />Back to history</button><h3>Measurement #{selectedId}</h3></header>
            {#if detailError}<p class="message error" role="alert">{detailError}</p>{/if}
            {#if detailLoading}<p class="empty">Loading saved measurement…</p>
            {:else if detail}
                <div class="record-meta"><strong>{detail.record.stringKey} · {historyTime(detail.record.measuredAt)}</strong><span class="quality">{detail.record.qualityCode}</span><span>Coverage {detail.record.coverageCount ?? '—'} / {detail.record.configuredCellCount ?? '—'}</span></div>
                {#if detail.record.eligibilitySource === 'CURRENT_INFERRED'}<p class="note">Discharge eligibility: inferred from current direction.</p>{/if}
                {#if detail.record.availabilityWarning}<p class="message warning" role="status">{detail.record.availabilityWarning}</p>{/if}
                <p class="note">SoC method: {detail.record.socMethod ?? '—'} · SoH method: {detail.record.sohMethod ?? '—'}</p>
                <dl class="measurements">
                    {#each MEASUREMENT_FIELDS as field, index}
                        <div><dt><span>{index + 1}.</span> {field.label}</dt><dd>{number(detail.record[field.key], field.digits)} <small>{field.unit}</small></dd>{#if 'cell' in field}<small>Cell {detail.record[field.cell] ?? '—'}</small>{/if}</div>
                    {/each}
                </dl>
                <h4>Settings used for this measurement</h4>
                {#if Object.keys(detail.usedConfig).length}
                    <dl class="measurements">
                        {#each USED_CONFIG_FIELDS as field (field.key)}
                            <div>
                                <dt>{field.label}</dt>
                                <dd>{detail.usedConfig[field.key] ?? '—'}
                                    {#if detail.usedConfig[field.key] != null && field.unit}<small>{field.unit}</small>{/if}
                                </dd>
                            </div>
                        {/each}
                    </dl>
                {:else}
                    <p class="note">No saved configuration is available for this measurement.</p>
                {/if}
                <h4>Reasons for saving</h4>
                <div class="table-scroll"><table class="reason-table"><thead><tr><th>Reason</th><th>Occurrence</th><th>Due</th><th>Observed</th><th>Threshold</th><th>Reference value</th><th>Milestone (Ah)</th></tr></thead><tbody>{#each detail.record.reasons as entry}<tr><td>{monitoringLabel(entry.code)}</td><td>{entry.occurrenceNumber}</td><td>{historyTime(entry.dueAt)}</td><td>{number(entry.observedValue, 3)}</td><td>{number(entry.thresholdValue, 3)}</td><td>{number(entry.referenceValue, 3)}</td><td>{number(entry.milestoneAh, 3)}</td></tr>{/each}</tbody></table></div>
                <h4>Saved cell evidence {detail.cells.length ? `(${detail.cells.length})` : ''}</h4>
                {#if detail.cells.length}<div class="table-scroll evidence"><table><thead><tr><th>Cell</th><th>Voltage (V)</th><th>Resistance (µΩ)</th><th>Temperature (°C)</th><th>SoC (%)</th><th>SoH (%)</th><th>Quality</th></tr></thead><tbody>{#each detail.cells as cell}<tr><td>{cell.cellIndex}</td><td>{number(cell.voltageV, 3)}</td><td>{number(cell.resistanceUohm, 1)}</td><td>{number(cell.temperatureC, 1)}</td><td>{number(cell.socPct, 1)}</td><td>{number(cell.sohPct, 1)}</td><td>{cell.qualityCode}</td></tr>{/each}</tbody></table></div>{:else}<p class="note">No per-cell evidence is attached to this measurement. Cell evidence is saved for the applicable test / 10 Ah reasons.</p>{/if}
            {/if}
        </section>
    {:else}
        <section class="panel">
            <div class="table-scroll"><table class="history-table"><thead><tr><th>Measured at (UTC+07:00)</th><th>String</th><th>Reasons</th><th>Battery voltage (V)</th><th>Current (A)</th><th>Quality / coverage</th><th><span class="visually-hidden">Details</span></th></tr></thead><tbody>
                {#each records as entry (entry.id)}<tr><td>{historyTime(entry.measuredAt)}</td><td>{entry.stringKey}</td><td><div class="reason-labels">{#each entry.reasons as entryReason}<span>{monitoringLabel(entryReason.code)}{entryReason.milestoneAh === null ? '' : ` · ${entryReason.milestoneAh} Ah`}</span>{/each}</div></td><td>{number(entry.batteryVoltageV)}</td><td>{number(entry.batteryCurrentA)}</td><td><span class="quality">{entry.qualityCode}</span><small class="coverage">{entry.coverageCount ?? '—'} / {entry.configuredCellCount ?? '—'}</small></td><td><button class="icon-button" type="button" onclick={() => void showDetail(entry.id)} aria-label={`View measurement ${entry.id}`}><Eye size={17} /></button></td></tr>{/each}
            </tbody></table></div>
            {#if loading}<p class="empty">Loading saved measurements…</p>{:else if !loaded}<p class="empty">Measurement history is unavailable. Apply filters to retry.</p>{:else if !records.length}<p class="empty">No section 14 measurements match these filters.</p>{/if}
            <footer><span>Page {pageIndex + 1} · {records.length} record{records.length === 1 ? '' : 's'}</span><div><button class="secondary" type="button" disabled={loading || !pageIndex} onclick={previous}><ChevronLeft size={16} />Previous</button><button class="secondary" type="button" disabled={loading || !nextCursor} onclick={next}>Next<ChevronRight size={16} /></button></div></footer>
        </section>
    {/if}
</section>

<style>
    .page .filters input,
    .page .filters select,
    .page .panel th,
    .page .panel td {
        font-size: inherit;
    }
    .warning{border-color:#f2d38c;color:#8a570d;background:#fff8e8}
    .page{min-width:0;color:#40516f;font-size:14px;line-height:1.5}.page-head{display:flex;justify-content:space-between;align-items:start;gap:16px;margin-bottom:16px}.page-head h2{margin:0;color:#172b4d;font-size:24px;font-weight:500}.page-head p{margin:7px 0;color:#718096;font-size:14px;line-height:1.5}.filters{display:flex;flex-wrap:wrap;align-items:end;gap:12px;padding:15px;border:1px solid #dfe6f0;border-radius:10px;background:#fff}.filters label{display:grid;flex:1;min-width:160px;gap:6px;color:#536078;font-size:inherit}input,select{height:39px;min-width:0;width:100%;padding:0 9px;border:1px solid #d7dfeb;border-radius:7px;background:#fff;color:#273853;font:inherit}.note{color:#718096;font-size:inherit;line-height:1.6}.panel{overflow:hidden;margin-top:15px;border:1px solid #dfe6f0;border-radius:10px;background:#fff}.table-scroll{overflow:auto}table{width:100%;border-collapse:collapse;text-align:left;font-variant-numeric:tabular-nums}.history-table{min-width:860px}th{padding:13px 12px;border-bottom:1px solid #e1e7f0;background:#f6f8fc;color:#66758d;font-size:inherit;font-weight:600}td{padding:12px;border-bottom:1px solid #edf1f6;font-size:inherit}.reason-labels{display:flex;flex-direction:column;gap:4px;min-width:180px}.reason-labels span{font-size:inherit}.quality{display:inline-block;padding:3px 6px;border-radius:5px;background:#edf3fa;font-size:inherit}.coverage{display:block;margin-top:4px;color:#718096;font-size:inherit}.primary,.secondary,.icon-button{display:inline-flex;flex-shrink:0;align-items:center;justify-content:center;gap:6px;min-height:38px;padding:8px 12px;border:1px solid #cbd8ef;border-radius:7px;background:#fff;color:#1749ad;font:inherit;cursor:pointer}.primary{background:#1749ad;border-color:#1749ad;color:#fff}.icon-button{padding:7px;min-height:32px}button:disabled{opacity:.5;cursor:not-allowed}.message{padding:11px 13px;border:1px solid;border-radius:8px;font-size:inherit}.error{border-color:#f3cac6;color:#b42318;background:#fff1f0}.empty{padding:40px 20px;text-align:center;color:#718096;font-size:14px}footer{display:flex;align-items:center;justify-content:space-between;gap:12px;padding:13px 15px;color:#718096;font-size:inherit}footer>div{display:flex;gap:7px}.detail{padding:16px}.detail>header{display:flex;align-items:center;justify-content:space-between;gap:12px}.detail h3{margin:0;color:#31415c;font-size:16px;font-weight:500}.record-meta{display:flex;align-items:center;flex-wrap:wrap;gap:12px;margin-top:18px;font-size:inherit}.record-meta>span:last-child{color:#718096}.measurements{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:1px;overflow:hidden;margin:16px 0;border:1px solid #e1e7f0;border-radius:8px;background:#e1e7f0}.measurements>div{display:grid;gap:6px;padding:13px;background:#fff}.measurements dt{color:#718096;font-size:inherit}.measurements dt>span{color:#a0adbf}.measurements dd{margin:0;color:#31415c;font-size:16px}.measurements small{color:#718096;font-size:14px}.detail h4{margin:22px 0 10px;color:#40516f;font-size:14px;font-weight:500}.reason-table{min-width:850px}.evidence{max-height:420px}.evidence table{min-width:700px}.evidence th{position:sticky;top:0}.visually-hidden{position:absolute;overflow:hidden;width:1px;height:1px;clip-path:inset(50%)}@media(max-width:850px){.measurements{grid-template-columns:repeat(2,minmax(0,1fr))}}@media(max-width:520px){.page-head{align-items:stretch;flex-direction:column}.filters{align-items:stretch;flex-direction:column}.filters label{width:100%;min-width:0}footer{align-items:stretch;flex-direction:column}footer>div{justify-content:space-between}.measurements{grid-template-columns:1fr}.detail>header{align-items:start;flex-direction:column}}
</style>
