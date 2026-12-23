<script lang="ts">
    import type { BmsHealthDashboardItem } from '$lib/services/bms-runtime-health';

    let { item }: { item: BmsHealthDashboardItem } = $props();
    let { telemetry, runtimeHealth } = $derived(item);
    let calculation = $derived(telemetry.calculation);
    let snapshotTime = $derived(calculation.snapshotTimestamp
        ? new Date(calculation.snapshotTimestamp).toLocaleTimeString([], {
            hour: '2-digit', minute: '2-digit', second: '2-digit'
        })
        : 'N/A');
    let readiness = $derived(runtimeHealth?.componentsReady ? 'Ready' : runtimeHealth ? 'Starting' : 'Unavailable');
    let taState = $derived(!runtimeHealth ? 'Unavailable' : runtimeHealth.snapshotSequence === null
        ? 'Pending' : `${runtimeHealth.availableTaCount}/${runtimeHealth.expectedCellCount}`);
    let tcState = $derived(runtimeHealth?.tcDataState === 'AVAILABLE' ? 'Available'
        : runtimeHealth?.tcDataState === 'PENDING' ? 'Pending' : 'Unavailable');
    let diagnosticMessage = $derived.by(() => {
        if (calculation.snapshotStale) {
            return calculation.snapshotAgeMs === null
                ? 'Live snapshot is stale.'
                : `Live snapshot is ${Math.floor(calculation.snapshotAgeMs / 1000)} seconds old.`;
        }
        if (calculation.error) return `SoC / SoH calculation: ${calculation.error}`;
        if (telemetry.statusMessage) return telemetry.statusMessage;
        if (calculation.stringWarning) return calculation.stringWarning;
        if (calculation.unavailableTaCellIds.length) {
            return `TA unavailable: cells ${calculation.unavailableTaCellIds.join(', ')}`;
        }
        return calculation.calculatorAvailable ? '' : 'SoC / SoH calculator is not active.';
    });
    let provenance = $derived(telemetry.summary.sohEstimator);
    let estimatorMessage = $derived.by(() => {
        if (!provenance) return '';
        if (provenance.quality === 'AUTHORITATIVE') {
            return provenance.note ?? 'SoH uses the published Initial Baseline reference.';
        }
        if (provenance.state === 'ACTIVE_INITIAL_BASELINE' || provenance.quality === 'PROVISIONAL') {
            return provenance.note ?? 'Initial Baseline is in progress; this SoH is provisional and not authoritative.';
        }
        if (provenance.method === 'RESISTANCE_ESTIMATE' || provenance.state === 'NO_REFERENCE') {
            return provenance.note ?? 'SoH is estimated from resistance. Complete and publish an Initial Baseline for authoritative capacity-based SoH.';
        }
        return provenance.note ?? (provenance.quality === 'UNAVAILABLE' ? 'SoH estimator data is unavailable.' : '');
    });
</script>

<article class="string-status">
    <h3>ID{item.config.stringIndex}</h3>
    <div class="status-meta">
        <span class="readiness" title="Readiness of the configured TA/TC OpenEMS components, independent of sensor data">
            <i class:ready={readiness === 'Ready'} class:starting={readiness === 'Starting'}></i>Readiness: {readiness}
        </span>
        <span title="Fresh sensor data from the latest complete acquisition snapshot">TA {taState} · TC {tcState}</span>
        <span>Snapshot {calculation.snapshotSequence ?? 'N/A'} · Updated {snapshotTime}</span>
    </div>
    {#if diagnosticMessage}<p class="status-note warning">{diagnosticMessage}</p>{/if}
    {#if estimatorMessage}
        <p class="status-note" class:warning={provenance?.quality !== 'AUTHORITATIVE'}>
            <strong>Baseline estimator</strong> · {estimatorMessage}
        </p>
    {/if}
</article>

<style>
    .string-status {
        min-width: 0;
        overflow: hidden;
        border: 1px solid #e1e7f0;
        border-radius: 9px;
        background: #f8fafd;
        overflow-wrap: anywhere;
    }
    h3 {
        margin: 0;
        padding: clamp(8px, .65vw, 14px) clamp(12px, .9vw, 22px) 0;
        color: #30455f;
        font-size: clamp(.875rem, 1.05vw, 1rem);
        font-weight: 500;
    }
    .status-meta {
        display: flex;
        flex-wrap: wrap;
        align-items: center;
        gap: 5px 14px;
        padding: clamp(6px, .55vw, 12px) clamp(12px, .9vw, 22px);
        color: #52637a;
        font-size: clamp(.75rem, .85vw, .875rem);
    }
    .readiness { display: inline-flex; align-items: baseline; gap: 6px; font-weight: 600; }
    .readiness i { flex: none; width: 7px; height: 7px; border-radius: 50%; background: #98a3b2; }
    .readiness i.ready { background: #39a867; }
    .readiness i.starting { background: #dfa83e; }
    .status-note {
        margin: 0;
        padding: clamp(7px, .55vw, 12px) clamp(12px, .9vw, 22px);
        border-top: 1px solid #e7efe9;
        color: #35664d;
        background: #f4faf6;
        font-size: clamp(.75rem, .85vw, .875rem);
        line-height: 1.4;
    }
    .status-note.warning { border-color: #efdfb8; color: #806127; background: #fff9eb; }
</style>
