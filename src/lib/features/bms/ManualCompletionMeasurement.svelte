<script lang="ts">
	import type { CalibrationManualCompletionMeasurement } from '$lib/services/bms-api';
	import { formatCalibrationTime } from '$lib/services/calibration-time';

	let { measurement }: { measurement: CalibrationManualCompletionMeasurement } = $props();

	function reading(value: number | null | undefined, unit: string) {
		return value == null || !Number.isFinite(value) ? '—' : `${Number(value.toFixed(4))} ${unit}`;
	}
</script>

<dl class="measurements">
	<div><dt>Measured at</dt><dd>{formatCalibrationTime(measurement.measuredAt)}</dd></div>
	<div><dt>Measurement quality</dt><dd>{measurement.quality ?? '—'}</dd></div>
	<div><dt>String voltage</dt><dd>{reading(measurement.stringVoltageV, 'V')}</dd></div>
	<div><dt>Current</dt><dd>{reading(measurement.currentA, 'A')}</dd></div>
	<div><dt>Ambient temperature</dt><dd>{reading(measurement.ambientTemperatureC, '°C')}</dd></div>
</dl>
{#if measurement.criteria?.length}
	<div class="criteria">
		<table>
			<thead><tr><th scope="col">Criterion</th><th scope="col">Measured</th><th scope="col">Accepted range</th><th scope="col">Result</th></tr></thead>
			<tbody>
				{#each measurement.criteria as criterion}
					<tr>
						<th scope="row">{criterion.label}</th><td>{reading(criterion.actual, criterion.unit)}</td>
						<td>
							{#if criterion.minimum != null && criterion.maximum != null}
								{reading(criterion.minimum, criterion.unit)}–{reading(criterion.maximum, criterion.unit)}
							{:else if criterion.minimum != null}
								≥ {reading(criterion.minimum, criterion.unit)}
							{:else}
								≤ {reading(criterion.maximum, criterion.unit)}
							{/if}
						</td>
						<td>{criterion.met == null ? 'Not verified' : criterion.met ? 'Met' : 'Not met'}</td>
					</tr>
				{/each}
			</tbody>
		</table>
	</div>
{/if}

<style>
	.measurements { display: flex; flex-wrap: wrap; gap: 0.7rem 1.2rem; }
	dt, td { color: #40546b; }
	dd { margin: 0.15rem 0 0; font-weight: 600; }
	.criteria { overflow: auto; }
	table { width: 100%; border-collapse: collapse; }
	th, td { padding: 0.45rem; text-align: left; border-bottom: 1px solid #e6edf6; }
</style>
