<script lang="ts">
    import { ArrowUpRight, X } from '@lucide/svelte';
    import { decodeModuleIndices, moduleRanges } from '$lib/services/bms-alarm-modules';
    import { alarmOccurrenceEvaluation } from '$lib/services/bms-alarm-summary';
    import type { BmsAlarmEvaluation, BmsAlarmOccurrence, BmsMonitoringFrame } from '$lib/services/bms-api';
    import { ALARM_TYPES, monitoringLabel } from '$lib/services/bms-monitoring-history';

    let { stringLabel, cellCount, alarmOccurrences, monitoring, onOpenAlerts }: {
        stringLabel: string;
        cellCount: number;
        alarmOccurrences: BmsAlarmOccurrence[] | null;
        monitoring: BmsMonitoringFrame | null;
        onOpenAlerts: () => void;
    } = $props();

    const id = $props.id();
    const statusLabels = {
        active: 'Active',
        'last-active': 'Last known active',
        stale: 'Stale',
        unavailable: 'Unavailable',
        invalid: 'Invalid evaluation',
        clear: 'No active alarm'
    };

    let dialog: HTMLDialogElement;
    let content: HTMLDivElement;

    const rows = $derived.by(() => {
        const byAlarm = new Map<string, BmsAlarmOccurrence[]>(ALARM_TYPES.map((alarm) => [alarm, []]));
        for (const occurrence of alarmOccurrences ?? []) {
            if (!occurrence.conditionActive) continue;
            const occurrences = byAlarm.get(occurrence.alarm);
            if (occurrences) occurrences.push(occurrence);
            else byAlarm.set(occurrence.alarm, [occurrence]);
        }

        return Array.from(byAlarm, ([alarm, occurrences]) => ({
            alarm,
            status: alarmStatus(alarm, occurrences),
            affected: affectedCells(occurrences)
        }));
    });

    function alarmStatus(alarm: string, occurrences: BmsAlarmOccurrence[]): keyof typeof statusLabels {
        if (alarmOccurrences === null) return 'unavailable';
        if (occurrences.length) {
            return occurrences.every((occurrence) => alarmOccurrenceEvaluation(monitoring, occurrence) === 'AVAILABLE')
                ? 'active'
                : 'last-active';
        }
        if (monitoring?.stale) return 'stale';
        const evaluation = alarmOccurrenceEvaluation(monitoring, { alarm, cellIndex: null });
        if (evaluation === 'INVALID') return 'invalid';
        if (evaluation !== 'AVAILABLE') return 'unavailable';

        const resistanceEvaluations = monitoring?.cellResistanceEvaluations;
        if (alarm === 'CELL_RESISTANCE' && resistanceEvaluations) {
            // The aggregate is available when any cell is evaluable. Check coverage before showing a clear row.
            const evaluations = Array.from({ length: cellCount }, (_, index): BmsAlarmEvaluation | undefined =>
                resistanceEvaluations[index + 1]);
            if (evaluations.includes('INVALID')) return 'invalid';
            if (evaluations.some((status) => status !== 'AVAILABLE')) return 'unavailable';
        }
        return 'clear';
    }

    function affectedCells(occurrences: BmsAlarmOccurrence[]) {
        if (!occurrences.length) return '';

        const subjects = occurrences.map((occurrence) => {
            // Grouped incidents carry current membership independently of their historical members.
            const indices = occurrence.cellIndex === null ? occurrence.currentAffectedCellIndices : [occurrence.cellIndex];
            return decodeModuleIndices(indices).filter((index) => index <= cellCount);
        });
        const ranges = moduleRanges(subjects.flat());
        return [subjects.some((indices) => !indices.length) ? 'String' : '', ranges].filter(Boolean).join(' · ');
    }

    export function open() {
        if (dialog.open) return;
        dialog.showModal();
        content.scrollTop = 0;
    }

    function openMonitor() {
        dialog.close();
        onOpenAlerts();
    }
</script>

<dialog bind:this={dialog} aria-labelledby={`${id}-title`}>
    <div class="layout">
        <header class="dialog-header">
            <h2 id={`${id}-title`}>{stringLabel} alarm heatmap</h2>
            <button type="button" class="close" aria-label="Close alarm heatmap" onclick={() => dialog.close()}><X size={20} /></button>
        </header>

        <!-- svelte-ignore a11y_no_noninteractive_tabindex (The scroll region needs keyboard focus.) -->
        <div class="content" bind:this={content} role="region" aria-label="Alarm types and status" tabindex="0">
            <ol class="alarm-grid">
                {#each rows as { alarm, status, affected }, index (alarm)}
                    <li class={status}>
                        <div class="alarm-heading">
                            <span class="alarm-number">#{index + 1}</span>
                            <h3 class="alarm-name">{monitoringLabel(alarm)}</h3>
                        </div>
                        <span class="alarm-status">{statusLabels[status]}</span>
                        {#if affected}<span class="affected">Affected: {affected}</span>{/if}
                    </li>
                {/each}
            </ol>
        </div>

        <footer>
            <button type="button" class="monitor" onclick={openMonitor}>Open Alarm Monitor <ArrowUpRight size={16} aria-hidden="true" /></button>
        </footer>
    </div>
</dialog>

<style>
    dialog { box-sizing: border-box; width: min(740px, calc(100% - 24px)); max-width: none; padding: 0; overflow: hidden; border: 1px solid #dfe6f0; border-radius: 14px; background: #fff; color: #263b5b; box-shadow: 0 16px 48px #172b4d40; }
    dialog::backdrop { background: #12233c80; }
    .layout { display: flex; flex-direction: column; max-height: calc(100vh - 32px); max-height: calc(100dvh - 32px); }
    .dialog-header { display: flex; flex: none; align-items: center; justify-content: space-between; gap: 8px; padding: 6px 14px; border-bottom: 1px solid #e4ebf3; }
    h2 { margin: 0; font-size: clamp(1.0625rem, 2.7vw, 1.25rem); font-weight: 500; }
    button { font: inherit; cursor: pointer; }
    button:focus-visible { outline: 2px solid #2452b5; outline-offset: 2px; }
    .close { display: grid; flex: none; place-items: center; width: 44px; height: 44px; padding: 0; border: 0; border-radius: 8px; color: inherit; background: transparent; }
    .close:hover { background: #edf2f9; }
    .content { min-height: 0; padding: 12px 14px; overflow: auto; overscroll-behavior: contain; }
    .content:focus-visible { outline: 2px solid #2452b5; outline-offset: -2px; }
    .alarm-grid { display: grid; grid-template-columns: repeat(4, minmax(0, 1fr)); gap: 8px; margin: 0; padding: 0; list-style: none; }
    .alarm-grid > li { display: grid; grid-template-rows: 1fr auto auto; gap: 5px; min-width: 0; min-height: 92px; padding: 9px; border: 1px solid var(--edge); border-radius: 7px; color: var(--tone); background: var(--fill); overflow-wrap: anywhere; }
    .alarm-heading { display: flex; align-items: baseline; gap: 6px; }
    .alarm-number { flex: none; font-size: 12px; font-weight: 600; font-variant-numeric: tabular-nums; }
    .alarm-name { min-width: 0; margin: 0; color: #263b5b; font-size: 14px; line-height: 1.35; font-weight: 500; }
    .alarm-status { font-size: 13px; font-weight: 600; }
    .affected { color: #40516b; font-size: 12px; line-height: 1.3; font-variant-numeric: tabular-nums; }
    .active { --tone: #a02324; --fill: #ffe5e4; --edge: #d98e8d; }
    .last-active { --tone: #803705; --fill: #ffebcd; --edge: #d6a16a; }
    .stale { --tone: #72541c; --fill: #fff7e5; --edge: #dfc993; }
    .invalid { --tone: #623899; --fill: #f2eafa; --edge: #c8b1e0; }
    .unavailable { --tone: #46566f; --fill: #eef2f7; --edge: #c6d0df; }
    .clear { --tone: #236245; --fill: #eaf7ef; --edge: #a8cfb9; }
    footer { display: flex; flex: none; justify-content: flex-end; padding: 8px 14px; border-top: 1px solid #e4ebf3; }
    .monitor { display: flex; align-items: center; justify-content: center; gap: 7px; min-height: 44px; padding: 6px 12px; border: 1px solid #2452b5; border-radius: 7px; background: #2452b5; color: #fff; font-size: 14px; font-weight: 600; }
    .monitor:hover { background: #183d8e; }
    @media (max-width: 590px) {
        .alarm-grid { grid-template-columns: repeat(2, minmax(0, 1fr)); }
    }
</style>
