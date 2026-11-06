<script lang="ts">
	import { ChevronRight } from '@lucide/svelte';
	import type { CalibrationEventDetail } from '$lib/services/bms-api';
	import { INITIAL_BASELINE_STAGE_GROUPS } from './initial-baseline-real';

	let { event, expanded, onOpen }: { event: CalibrationEventDetail; expanded: boolean; onOpen: () => void } = $props();
	const initialPhaseLabels = ['Pre-check', 'Initial charge', 'Cool-down', 'Discharge test', 'Recovery charge', 'Summary data'];
	let stage = $derived(event.stages.find(value => value.calibrationStageId === event.currentStageId) ?? null);
	let process = $derived(event.processes.find(value => value.calibrationStageId === event.currentStageId && (value.state === 'ACTIVE' || value.state === 'BLOCKED')) ?? null);
	let phases = $derived.by(() => {
		if (event.eventType !== 'INITIAL_BASELINE') {
			return event.stages.map(value => ({
				label: stageLabel(value.type),
				done: isFinished(value.state),
				current: value.calibrationStageId === event.currentStageId
			}));
		}
		return INITIAL_BASELINE_STAGE_GROUPS.map((types, index) => {
			const stages = event.stages.filter(value => (types as readonly string[]).includes(value.type));
			return {
				label: initialPhaseLabels[index],
				done: stages.length > 0 && stages.every(value => isFinished(value.state)),
				current: stages.some(value => value.calibrationStageId === event.currentStageId)
			};
		});
	});
	let phaseIndex = $derived(phases.findIndex(value => value.current));
	let completedPhases = $derived(phases.filter(value => value.done).length);

	function isFinished(state: string) {
		return state === 'COMPLETED' || state === 'SKIPPED';
	}

	function stageLabel(type: string) {
		const labels: Record<string, string> = {
			PREREQUISITES: 'Pre-check',
			INITIAL_CHARGE: 'Initial charge',
			PRE_DISCHARGE_FLOAT: 'Cool-down',
			WAITING_FOR_LOAD: 'Discharge test',
			DISCHARGE: 'Discharge test',
			LOAD_DISCONNECT: 'Discharge test',
			RECHARGE: 'Recovery charge',
			POST_RECHARGE_FLOAT: 'Recovery charge',
			BASELINE_CAPTURE: 'Recovery charge',
			COMPLETION: 'Summary data'
		};
		return labels[type] ?? readable(type);
	}

	function readable(value: string) {
		return value.replaceAll('_', ' ').toLowerCase().replace(/\b\w/g, letter => letter.toUpperCase());
	}
</script>

<section class="calibration-strip" class:attention={event.status !== 'ACTIVE'} aria-label="Calibration event">
	<div class="calibration-copy">
		<div class="event-heading">
			<span>Calibration Event #{event.calibrationEventId}</span>
			<span class="state">{event.status.replaceAll('_', ' ')}</span>
		</div>
		<strong>{#if phaseIndex >= 0}Step {phaseIndex + 1} of {phases.length} · {/if}{stage ? stageLabel(stage.type) : 'Preparing event'}</strong>
		{#if process}<span class="process">{readable(process.type)} · {readable(process.state)}</span>{/if}
		{#if stage?.blockerCode}<span class="blocker">Waiting for attention: {stage.blockerCode.replaceAll('_', ' ').toLowerCase()}</span>{/if}
	</div>
	<button type="button" aria-label={`View details for calibration event #${event.calibrationEventId}`} onclick={onOpen}>
		View details <ChevronRight size={16} aria-hidden="true" />
	</button>
	{#if expanded && phases.length}
		<div class="phase-progress">
			<progress max={phases.length} value={completedPhases} aria-label="Completed calibration phases"></progress>
			<ol>
				{#each phases as phase}
					<li class:done={phase.done} class:current={phase.current} aria-current={phase.current ? 'step' : undefined}>
						{phase.label}
					</li>
				{/each}
			</ol>
		</div>
	{/if}
</section>

<style>
	.calibration-strip {
		display: flex;
		flex-wrap: wrap;
		align-items: center;
		justify-content: space-between;
		gap: 8px 12px;
		min-width: 0;
		padding: 9px 11px;
		border: 1px solid #d9e5f6;
		border-radius: 9px;
		background: #f8fbff;
	}
	.calibration-strip.attention { border-color: #e8d5ad; background: #fffdf8; }
	.calibration-copy { display: grid; flex: 1 1 180px; gap: 3px; min-width: 0; overflow-wrap: anywhere; }
	.event-heading { display: flex; flex-wrap: wrap; align-items: center; gap: 5px 8px; color: #526784; font-size: 13px; }
	.calibration-copy strong { color: #294465; font-size: 14px; font-weight: 600; }
	.state { padding: 3px 7px; border-radius: 10px; color: #285aa9; background: #e4edfc; font-size: 11px; font-weight: 700; }
	.attention .state { color: #865f1e; background: #f8eacb; }
	.process, .blocker { color: #526784; font-size: 13px; }
	.blocker { color: #865f20; }
	.phase-progress { flex: 1 0 100%; min-width: 0; }
	.phase-progress progress { display: block; width: 100%; height: 9px; accent-color: #3268c4; }
	.phase-progress ol {
		display: grid;
		grid-template-columns: repeat(auto-fit, minmax(min(100%, 120px), 1fr));
		gap: 4px 12px;
		margin: 6px 0 0;
		padding-inline-start: 20px;
		color: #526784;
		font-size: 13px;
	}
	.phase-progress .done { color: #267449; }
	.phase-progress .current { color: #2452a4; font-weight: 600; }
	button {
		display: inline-flex;
		align-items: center;
		gap: 4px;
		min-height: 40px;
		padding: 5px 8px;
		border: 1px solid #d6e2f3;
		border-radius: 7px;
		color: #1749ad;
		background: #fff;
		font: inherit;
		font-size: 13px;
		font-weight: 600;
		cursor: pointer;
	}
	button:hover { background: #edf3ff; }
	button:focus-visible { outline: 2px solid #2653ba; outline-offset: 2px; }
	@container (max-width: 280px) {
		.calibration-strip { padding: 7px; }
	}
</style>
