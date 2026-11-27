<script lang="ts">
    import { onMount } from 'svelte';
    import { ArrowLeft, ChevronLeft, ChevronRight, Download, Eye, RefreshCw } from '@lucide/svelte';
    import MeasurementHistoryChart from './MeasurementHistoryChart.svelte';
    import { hasBmsSession, listBmsStrings, type BatteryString } from '$lib/services/bms-api';
    import { downloadMeasurementHistory, getMeasurementHistory, historyCalendarYears, historyRange, historyTime, listMeasurementHistory, listMeasurementHistorySeries, listMeasurementHistoryAggregateSeries,
        MEASUREMENT_FIELDS, MEASUREMENT_QUALITIES, MEASUREMENT_REASONS, USED_CONFIG_FIELDS, monitoringLabel,
        type MeasurementAggregateRow, type MeasurementDetail, type MeasurementFilters, type MeasurementRecord } from '$lib/services/bms-monitoring-history';

    let { initialStringKey = '' }: { initialStringKey?: string } = $props();
    const PAGE_SIZE = 50;
    type HistoryView = 'graph' | 'table';
    type MetricKey = typeof MEASUREMENT_FIELDS[number]['key'];
    type TimeFilter = 'date' | 'hour' | 'month' | 'year';

    let view = $state<HistoryView>('graph');
    let metricKey = $state<MetricKey>('batteryVoltageV');
    let metric = $derived(MEASUREMENT_FIELDS.find(field => field.key === metricKey) ?? MEASUREMENT_FIELDS[0]);
    let graphTab = $state<HTMLButtonElement>();
    let tableTab = $state<HTMLButtonElement>();
    let strings = $state<BatteryString[]>([]);
    let stringKey = $state(''), from = $state(''), to = $state(''), reason = $state(''), quality = $state('');
    let timeFilter = $state<TimeFilter>('date');
    let appliedTimeFilter = $state<TimeFilter>('date');
    let fromHour = $state('00'), toHour = $state('23');
    let fromMonthYear = $state(''), toMonthYear = $state('');
    let fromMonthNumber = $state('01'), toMonthNumber = $state('12');
    let fromMonth = $derived(fromMonthYear ? `${fromMonthYear}-${fromMonthNumber}` : '');
    let toMonth = $derived(toMonthYear ? `${toMonthYear}-${toMonthNumber}` : '');
    let calendarYears = $state<number[]>([]);
    const months = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
    let fromYear = $state<number>(), toYear = $state<number>();
    let aggregation = $state<'average' | 'max'>('average');
    const hours = Array.from({ length: 24 }, (_, hour) => String(hour).padStart(2, '0'));
    let records = $state<MeasurementRecord[]>([]), applied = $state<MeasurementFilters>({});
    let graphRecords = $state<MeasurementRecord[]>([]);
    let period = $derived<'sample' | 'month' | 'year'>(appliedTimeFilter === 'month' || appliedTimeFilter === 'year' ? appliedTimeFilter : 'sample');
    let aggregateRows = $state<MeasurementAggregateRow[]>([]);
    let aggregatePageIndex = $state(0);
    let cursors = $state<(string | undefined)[]>([undefined]);
    let pageIndex = $state(0), nextCursor = $state<string | null>(null);
    let initializing = $state(true), filtersReady = $state(false);
    let loading = $state(false), exporting = $state(false), detailLoading = $state(false);
    let graphLoading = $state(false), graphLoaded = $state(false), graphError = $state('');
    let error = $state(''), tableError = $state(''), detailError = $state('');
    let detail = $state<MeasurementDetail | null>(null), selectedId = $state<number | null>(null), loaded = $state(false);
    let viewReady = $derived(period !== 'sample' || view === 'graph' ? graphLoaded : loaded);
    let generation = 0, detailGeneration = 0;
    let graphRequest: AbortController | null = null;
    let mounted = true;

    onMount(() => {
        calendarYears = historyCalendarYears();
        void initialize();
        return () => {
            mounted = false;
            generation += 1;
            detailGeneration += 1;
            graphRequest?.abort();
        };
    });

    function message(cause: unknown) {
        return cause instanceof Error ? cause.message : 'The measurement history request failed.';
    }
    function number(value: number | null, digits = 2) {
        return value === null ? '—' : value.toFixed(digits);
    }
    async function initialize() {
        try {
            if (!hasBmsSession()) throw new Error('Sign in to view measurement history.');
            const available = await listBmsStrings();
            if (!mounted) return;
            strings = available;
            stringKey = initialStringKey;
            filtersReady = true;
            initializing = false;
            await refreshFilters(initialStringKey ? { stringKey: initialStringKey } : {});
        } catch (cause) {
            if (mounted) {
                error = message(cause);
                initializing = false;
            }
        }
    }
    async function loadGraph(filters: MeasurementFilters) {
        graphRequest?.abort();
        const request = new AbortController();
        graphRequest = request;
        graphLoading = true;
        graphError = '';
        graphLoaded = false;
        graphRecords = [];
        aggregateRows = [];
        aggregatePageIndex = 0;
        try {
            if (period === 'sample') {
                const values = await listMeasurementHistorySeries(filters, request.signal);
                if (!mounted || request.signal.aborted) return;
                graphRecords = values;
            } else {
                const rows = await listMeasurementHistoryAggregateSeries({
                    ...filters,
                    period: period === 'month' ? 'MONTH' : 'YEAR',
                    aggregation: aggregation === 'average' ? 'AVERAGE' : 'MAX'
                }, request.signal);
                if (!mounted || request.signal.aborted) return;
                aggregateRows = rows;
            }
            graphLoaded = true;
        } catch (cause) {
            if (mounted && !request.signal.aborted) graphError = message(cause);
        } finally {
            if (mounted && graphRequest === request) {
                graphLoading = false;
                graphRequest = null;
            }
        }
    }
    async function load(filters: MeasurementFilters, index: number, cursor?: string) {
        const request = ++generation;
        loading = true;
        tableError = '';
        records = [];
        closeDetail();
        try {
            const page = await listMeasurementHistory({ ...filters, cursor, limit: PAGE_SIZE });
            if (!mounted || request !== generation) return;
            records = page.records;
            nextCursor = page.nextCursor;
            pageIndex = index;
            loaded = true;
        } catch (cause) {
            if (mounted && request === generation) {
                tableError = message(cause);
                loaded = false;
                nextCursor = null;
            }
        } finally {
            if (mounted && request === generation) loading = false;
        }
    }
    async function refreshFilters(filters: MeasurementFilters) {
        generation += 1;
        graphRequest?.abort();
        graphRequest = null;
        graphRecords = [];
        aggregateRows = [];
        aggregatePageIndex = 0;
        graphLoaded = false;
        graphLoading = false;
        graphError = '';
        records = [];
        loaded = false;
        loading = false;
        cursors = [undefined];
        pageIndex = 0;
        nextCursor = null;
        error = '';
        tableError = '';
        applied = { ...filters };
        closeDetail();
        if (period !== 'sample' || view === 'graph') await loadGraph(applied);
        else await load(applied, 0);
    }
    async function applyFilters() {
        try {
            let rangeFrom = from, rangeTo = to;
            if (timeFilter === 'hour') {
                rangeFrom = from ? `${from}T${fromHour}` : '';
                rangeTo = to ? `${to}T${toHour}` : '';
            } else if (timeFilter === 'month') {
                rangeFrom = fromMonth;
                rangeTo = toMonth;
            } else if (timeFilter === 'year') {
                rangeFrom = fromYear == null ? '' : String(fromYear).padStart(4, '0');
                rangeTo = toYear == null ? '' : String(toYear).padStart(4, '0');
            }
            const filters: MeasurementFilters = {
                ...historyRange(rangeFrom, rangeTo, timeFilter),
                ...(stringKey ? { stringKey } : {}),
                ...(reason ? { reason } : {}),
                ...(quality ? { quality } : {})
            };
            if (!filtersReady) {
                await initialize();
                return;
            }
            appliedTimeFilter = timeFilter;
            await refreshFilters(filters);
        } catch (cause) {
            error = message(cause);
        }
    }
    function selectView(nextView: HistoryView) {
        view = nextView;
        error = '';
        closeDetail();
        if (!filtersReady) return;
        if ((period !== 'sample' || view === 'graph') && !graphLoaded && !graphLoading) void loadGraph(applied);
        if (period === 'sample' && view === 'table' && !loaded && !loading) void load(applied, 0);
    }
    function navigateTabs(event: KeyboardEvent) {
        let nextView: HistoryView;
        if (event.key === 'Home') nextView = 'graph';
        else if (event.key === 'End') nextView = 'table';
        else if (event.key === 'ArrowLeft' || event.key === 'ArrowRight') nextView = view === 'graph' ? 'table' : 'graph';
        else return;
        event.preventDefault();
        selectView(nextView);
        (nextView === 'graph' ? graphTab : tableTab)?.focus();
    }
    async function next() {
        if (!nextCursor || loading) return;
        const cursor = nextCursor;
        const index = pageIndex + 1;
        cursors = [...cursors.slice(0, index), cursor];
        await load(applied, index, cursor);
    }
    async function previous() {
        if (pageIndex && !loading) await load(applied, pageIndex - 1, cursors[pageIndex - 1]);
    }
    async function showDetail(id: number) {
        const request = ++detailGeneration;
        selectedId = id; detail = null; detailLoading = true; detailError = '';
        try { const result = await getMeasurementHistory(id); if (request === detailGeneration) detail = result; }
        catch (cause) { if (request === detailGeneration) detailError = message(cause); }
        finally { if (request === detailGeneration) detailLoading = false; }
    }
    function closeDetail() { detailGeneration += 1; selectedId = null; detail = null; detailLoading = false; detailError = ''; }
    async function exportCsv() {
        if (!viewReady || exporting) return;
        exporting = true; error = '';
        try {
            await downloadMeasurementHistory(period === 'sample' ? applied : {
                ...applied,
                period: period === 'month' ? 'MONTH' : 'YEAR',
                aggregation: aggregation === 'average' ? 'AVERAGE' : 'MAX'
            });
        }
        catch (cause) { error = message(cause); }
        finally { exporting = false; }
    }
</script>

<section class="page">
    <header class="page-head"><div><h2>Measurement History</h2><p>Saved measurements selected by section 14, with the actual measurement time and reason.</p></div><button class="secondary" type="button" disabled={exporting || !viewReady} onclick={exportCsv}><Download size={16} />{exporting ? 'Exporting…' : 'Export filtered CSV'}</button></header>
    <form class="filters" onsubmit={event => { event.preventDefault(); void applyFilters(); }}>
        <label>String<select bind:value={stringKey} disabled={initializing}><option value="">All strings</option>{#each strings as item}<option value={item.id}>{item.id}</option>{/each}</select></label>
        <label>Time filter<select bind:value={timeFilter} disabled={initializing}><option value="date">By date</option><option value="hour">By hour</option><option value="month">By month</option><option value="year">By year</option></select></label>
        {#if timeFilter === 'month'}
            <fieldset class="month-filter">
                <legend>From month (UTC+07:00)</legend>
                <div class="month-controls">
                    <select aria-label="From month year (UTC+07:00)" bind:value={fromMonthYear} disabled={initializing}><option value="">Any year</option>{#each calendarYears as year}<option value={String(year)}>{year}</option>{/each}</select>
                    <select aria-label="From month (UTC+07:00)" bind:value={fromMonthNumber} disabled={initializing || !fromMonthYear}>{#each months as month, index}<option value={String(index + 1).padStart(2, '0')}>{month}</option>{/each}</select>
                </div>
            </fieldset>
            <fieldset class="month-filter">
                <legend>To month (UTC+07:00)</legend>
                <div class="month-controls">
                    <select aria-label="To month year (UTC+07:00)" bind:value={toMonthYear} disabled={initializing}><option value="">Any year</option>{#each calendarYears as year}<option value={String(year)}>{year}</option>{/each}</select>
                    <select aria-label="To month (UTC+07:00)" bind:value={toMonthNumber} disabled={initializing || !toMonthYear}>{#each months as month, index}<option value={String(index + 1).padStart(2, '0')}>{month}</option>{/each}</select>
                </div>
            </fieldset>
        {:else if timeFilter === 'year'}
            <label>From year (UTC+07:00)<select bind:value={fromYear} disabled={initializing}><option value={undefined}>Any year</option>{#each calendarYears as year}<option value={year}>{year}</option>{/each}</select></label>
            <label>To year (UTC+07:00)<select bind:value={toYear} disabled={initializing}><option value={undefined}>Any year</option>{#each calendarYears as year}<option value={year}>{year}</option>{/each}</select></label>
        {:else}
            <label>From date (UTC+07:00)<input type="date" bind:value={from} disabled={initializing} /></label>
            {#if timeFilter === 'hour'}
                <label class="hour-filter">From hour<select bind:value={fromHour} disabled={initializing}>{#each hours as hour}<option value={hour}>{hour}:00</option>{/each}</select></label>
            {/if}
            <label>To date (UTC+07:00)<input type="date" bind:value={to} disabled={initializing} /></label>
            {#if timeFilter === 'hour'}
                <label class="hour-filter">To hour<select bind:value={toHour} disabled={initializing}>{#each hours as hour}<option value={hour}>{hour}:00</option>{/each}</select></label>
            {/if}
        {/if}
        <label>Reason<select bind:value={reason} disabled={initializing}><option value="">All reasons</option>{#each MEASUREMENT_REASONS as item}<option value={item}>{monitoringLabel(item)}</option>{/each}</select></label>
        <label>Quality<select bind:value={quality} disabled={initializing}><option value="">All qualities</option>{#each MEASUREMENT_QUALITIES as item}<option value={item}>{monitoringLabel(item)}</option>{/each}</select></label>
        <button type="submit" class="primary" disabled={initializing}><RefreshCw size={16} />{initializing ? 'Loading…' : 'Apply filters'}</button>
    </form>
    <p class="note">The selected ending day, hour, month or year is included.</p>
    {#if error}<p class="message error" role="alert">{error}</p>{/if}
    {#if view === 'table' && tableError}<p class="message error" role="alert">{tableError}</p>{/if}
    <p class="note">SoC and remaining discharge time are eligible while fresh, valid current indicates discharge. This is inferred from current, rather than a physical charger switch. Missing values are shown as —. Times use UTC+07:00.</p>

    <div class="view-tabs" role="tablist" aria-label="Measurement history view">
        <button bind:this={graphTab} type="button" role="tab" id="history-graph-tab"
            aria-selected={view === 'graph'} aria-controls="history-graph-panel"
            tabindex={view === 'graph' ? 0 : -1} onclick={() => selectView('graph')} onkeydown={navigateTabs}>Graph</button>
        <button bind:this={tableTab} type="button" role="tab" id="history-table-tab"
            aria-selected={view === 'table'} aria-controls="history-table-panel"
            tabindex={view === 'table' ? 0 : -1} onclick={() => selectView('table')} onkeydown={navigateTabs}>Table</button>
    </div>

    {#if period !== 'sample' || view === 'graph'}
            <div class="graph-toolbar panel">
                <label>Measurement
                    <select bind:value={metricKey}>
                        {#each MEASUREMENT_FIELDS as field (field.key)}
                            <option value={field.key}>{field.label} ({field.unit})</option>
                        {/each}
                    </select>
                </label>
                {#if period !== 'sample'}
                    <label>Aggregation<select bind:value={aggregation} onchange={() => void loadGraph(applied)}><option value="average">Average</option><option value="max">Max</option></select></label>
                {/if}
                {#if graphLoaded}<span>{period === 'sample' ? graphRecords.length : aggregateRows.length} {period === 'sample' ? 'saved measurements' : 'summary rows'} · UTC+07:00</span>{/if}
            </div>
    {/if}

    {#if view === 'graph'}
        <div class="panel graph-panel" role="tabpanel" id="history-graph-panel" aria-labelledby="history-graph-tab">
            {#if graphLoading || initializing}
                <p class="empty" role="status">Loading saved measurements for the graph…</p>
            {:else if graphError}
                <p class="message error" role="alert">{graphError}</p>
                <button class="secondary graph-retry" type="button" onclick={() => void loadGraph(applied)}>Retry graph</button>
            {:else if graphLoaded && (period === 'sample' ? graphRecords.length : aggregateRows.length)}
                <MeasurementHistoryChart records={graphRecords} {metric} {period} {aggregation} rows={aggregateRows} />
            {:else if graphLoaded}
                <p class="empty">No saved measurements match these filters.</p>
            {:else}
                <p class="empty">Apply filters to load measurement history.</p>
            {/if}
        </div>
    {:else}
    <div role="tabpanel" id="history-table-panel" aria-labelledby="history-table-tab">
    {#if period !== 'sample'}
        <section class="panel">
            {#if graphLoading}
                <p class="empty" role="status">Loading saved measurement summaries…</p>
            {:else if graphError}
                <p class="message error" role="alert">{graphError}</p>
                <button class="secondary graph-retry" type="button" onclick={() => void loadGraph(applied)}>Retry summary</button>
            {:else if graphLoaded}
                <div class="table-scroll">
                    <table class="summary-table">
                        <thead><tr><th>{period === 'month' ? 'Month' : 'Year'} (UTC+07:00)</th><th>String</th><th>{aggregation === 'average' ? 'Average' : 'Max'} {metric.label} ({metric.unit})</th><th>Samples</th></tr></thead>
                        <tbody>
                            {#each aggregateRows.slice(aggregatePageIndex * PAGE_SIZE, (aggregatePageIndex + 1) * PAGE_SIZE) as row (`${row.stringKey}:${row.periodStart}`)}
                                <tr><td>{row.periodLabel}</td><td>{row.stringKey}</td><td>{number(row.values[metric.key], metric.digits)}</td><td>{row.counts[metric.key]}</td></tr>
                            {/each}
                        </tbody>
                    </table>
                </div>
                {#if !aggregateRows.length}<p class="empty">No saved measurements match these filters.</p>{/if}
                <footer>
                    <span>Page {aggregatePageIndex + 1} · {aggregateRows.length} summary row{aggregateRows.length === 1 ? '' : 's'}</span>
                    <div>
                        <button class="secondary" type="button" disabled={!aggregatePageIndex} onclick={() => aggregatePageIndex -= 1}><ChevronLeft size={16} />Previous</button>
                        <button class="secondary" type="button" disabled={(aggregatePageIndex + 1) * PAGE_SIZE >= aggregateRows.length} onclick={() => aggregatePageIndex += 1}>Next<ChevronRight size={16} /></button>
                    </div>
                </footer>
            {/if}
        </section>
    {:else if selectedId !== null}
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
    </div>
    {/if}
</section>

<style>
    .month-filter { flex: 1; min-width: 230px; margin: 0; padding: 0; border: 0; color: #536078; }
    .month-filter legend { margin-bottom: 6px; padding: 0; font-size: inherit; }
    .month-controls { display: grid; grid-template-columns: minmax(90px, 1fr) minmax(120px, 1.4fr); gap: 8px; }
    @media (max-width: 520px) { .month-filter { min-width: 0; width: 100%; flex-basis: 100%; } }

    .filters .hour-filter { flex: 0 1 110px; min-width: 100px; }
    @media (max-width: 520px) { .filters .hour-filter { flex: auto; min-width: 0; } }
    .view-tabs { display: flex; gap: 6px; margin-top: 20px; padding-bottom: 10px; border-bottom: 1px solid #dfe6f0; }
    .view-tabs button { min-height: 40px; padding: 8px 20px; border: 1px solid transparent; border-radius: 8px; background: transparent; color: #536078; font: inherit; cursor: pointer; }
    .view-tabs button[aria-selected="true"] { border-color: #cbd8ef; background: #eaf0ff; color: #1749ad; font-weight: 600; }
    .view-tabs button:focus-visible { outline: 2px solid #2452b5; outline-offset: 2px; }
    .graph-panel { padding: 18px; }
    .graph-toolbar { padding: 16px 18px; display: flex; flex-wrap: wrap; align-items: end; justify-content: space-between; gap: 12px; }
    .graph-toolbar label { display: grid; width: min(100%, 340px); gap: 6px; color: #536078; }
    .graph-toolbar span { color: #718096; }
    .graph-retry { margin: 0 18px 18px; }
    .summary-table { min-width: 560px; }
    @media (max-width: 520px) { .graph-panel { padding: 12px; } .graph-toolbar label { width: 100%; } }
    .page .filters input,
    .page .filters select,
    .page .graph-toolbar select,
    .page .panel th,
    .page .panel td {
        font-size: inherit;
    }
    .warning{border-color:#f2d38c;color:#8a570d;background:#fff8e8}
    .page{min-width:0;color:#40516f;font-size:14px;line-height:1.5}.page-head{display:flex;justify-content:space-between;align-items:start;gap:16px;margin-bottom:16px}.page-head h2{margin:0;color:#172b4d;font-size:24px;font-weight:500}.page-head p{margin:7px 0;color:#718096;font-size:14px;line-height:1.5}.filters{display:flex;flex-wrap:wrap;align-items:end;gap:12px;padding:15px;border:1px solid #dfe6f0;border-radius:10px;background:#fff}.filters label{display:grid;flex:1;min-width:160px;gap:6px;color:#536078;font-size:inherit}input,select{height:39px;min-width:0;width:100%;padding:0 9px;border:1px solid #d7dfeb;border-radius:7px;background:#fff;color:#273853;font:inherit}.note{color:#718096;font-size:inherit;line-height:1.6}.panel{overflow:hidden;margin-top:15px;border:1px solid #dfe6f0;border-radius:10px;background:#fff}.table-scroll{overflow:auto}table{width:100%;border-collapse:collapse;text-align:left;font-variant-numeric:tabular-nums}.history-table{min-width:860px}th{padding:13px 12px;border-bottom:1px solid #e1e7f0;background:#f6f8fc;color:#66758d;font-size:inherit;font-weight:600}td{padding:12px;border-bottom:1px solid #edf1f6;font-size:inherit}.reason-labels{display:flex;flex-direction:column;gap:4px;min-width:180px}.reason-labels span{font-size:inherit}.quality{display:inline-block;padding:3px 6px;border-radius:5px;background:#edf3fa;font-size:inherit}.coverage{display:block;margin-top:4px;color:#718096;font-size:inherit}.primary,.secondary,.icon-button{display:inline-flex;flex-shrink:0;align-items:center;justify-content:center;gap:6px;min-height:38px;padding:8px 12px;border:1px solid #cbd8ef;border-radius:7px;background:#fff;color:#1749ad;font:inherit;cursor:pointer}.primary{background:#1749ad;border-color:#1749ad;color:#fff}.icon-button{padding:7px;min-height:32px}button:disabled{opacity:.5;cursor:not-allowed}.message{padding:11px 13px;border:1px solid;border-radius:8px;font-size:inherit}.error{border-color:#f3cac6;color:#b42318;background:#fff1f0}.empty{padding:40px 20px;text-align:center;color:#718096;font-size:14px}footer{display:flex;align-items:center;justify-content:space-between;gap:12px;padding:13px 15px;color:#718096;font-size:inherit}footer>div{display:flex;gap:7px}.detail{padding:16px}.detail>header{display:flex;align-items:center;justify-content:space-between;gap:12px}.detail h3{margin:0;color:#31415c;font-size:16px;font-weight:500}.record-meta{display:flex;align-items:center;flex-wrap:wrap;gap:12px;margin-top:18px;font-size:inherit}.record-meta>span:last-child{color:#718096}.measurements{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:1px;overflow:hidden;margin:16px 0;border:1px solid #e1e7f0;border-radius:8px;background:#e1e7f0}.measurements>div{display:grid;gap:6px;padding:13px;background:#fff}.measurements dt{color:#718096;font-size:inherit}.measurements dt>span{color:#a0adbf}.measurements dd{margin:0;color:#31415c;font-size:16px}.measurements small{color:#718096;font-size:14px}.detail h4{margin:22px 0 10px;color:#40516f;font-size:14px;font-weight:500}.reason-table{min-width:850px}.evidence{max-height:420px}.evidence table{min-width:700px}.evidence th{position:sticky;top:0}.visually-hidden{position:absolute;overflow:hidden;width:1px;height:1px;clip-path:inset(50%)}@media(max-width:850px){.measurements{grid-template-columns:repeat(2,minmax(0,1fr))}}@media(max-width:520px){.page-head{align-items:stretch;flex-direction:column}.filters{align-items:stretch;flex-direction:column}.filters label{width:100%;min-width:0}footer{align-items:stretch;flex-direction:column}footer>div{justify-content:space-between}.measurements{grid-template-columns:1fr}.detail>header{align-items:start;flex-direction:column}}
</style>
