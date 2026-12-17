<script lang="ts">
	import type { BmsIec104ServerState } from '$lib/services/bms-iec104-server';

	type Point = BmsIec104ServerState['pointMap'][number];

	const SINGLE_POINT_TYPE_ID = 1;
	const FLOAT_MEASUREMENT_TYPE_ID = 13;
	const alarmMeanings: Partial<Record<number, string>> = {
		1101: 'A sensor or module fault is active.',
		1102: 'At least one data alarm selected in Alarm → Alarm Mapping is active.'
	};

	let { points }: { points: Point[] } = $props();
	let selectedAddress = $state<number>();
	let selectedCell = $state<{ address: number; index: number }>();

	const stringIds = $derived([...new Set(points.map((point) => point.commonAddress))].sort((a, b) => a - b));
	const stringId = $derived(
		selectedAddress !== undefined && stringIds.includes(selectedAddress) ? selectedAddress : stringIds[0]
	);
	const selectedPoints = $derived(points.filter((point) => point.commonAddress === stringId));
	const stringPoints = $derived(selectedPoints.filter((point) => point.cellIndex == null));
	const measurements = $derived(stringPoints.filter((point) => point.typeId !== SINGLE_POINT_TYPE_ID));
	const alarms = $derived(stringPoints.filter((point) => point.typeId === SINGLE_POINT_TYPE_ID));
	const cellIndices = $derived(
		[...new Set(selectedPoints.flatMap((point) => point.cellIndex == null ? [] : [point.cellIndex]))]
			.sort((left, right) => left - right)
	);
	const cellIndex = $derived(
		selectedCell && selectedCell.address === stringId && cellIndices.includes(selectedCell.index)
			? selectedCell.index
			: cellIndices[0]
	);
	const cellPoints = $derived(
		cellIndex === undefined ? [] : selectedPoints.filter((point) => point.cellIndex === cellIndex)
	);
	const cellMeasurements = $derived(cellPoints.filter((point) => point.typeId !== SINGLE_POINT_TYPE_ID));
	const cellAlarms = $derived(cellPoints.filter((point) => point.typeId === SINGLE_POINT_TYPE_ID));

	$effect(() => {
		if (selectedAddress !== stringId) selectedAddress = stringId;
		if (selectedCell && (selectedCell.address !== stringId || selectedCell.index !== cellIndex)) {
			selectedCell = undefined;
		}
	});

	function selectCell(event: Event & { currentTarget: HTMLSelectElement }) {
		if (stringId !== undefined) {
			selectedCell = { address: stringId, index: Number(event.currentTarget.value) };
		}
	}
</script>

{#snippet measurementTable(rows: Point[], captionId: string, caption: string)}
	<!-- svelte-ignore a11y_no_noninteractive_tabindex (Enable keyboard scrolling when the table overflows.) -->
	<div class="table-scroll" role="region" aria-labelledby={captionId} tabindex="0">
		<table>
			<caption id={captionId}>{caption}</caption>
			<thead>
				<tr>
					<th scope="col">Common address</th>
					<th scope="col">IOA</th>
					<th scope="col">Data</th>
					<th scope="col">Type ID</th>
					<th scope="col">Encoding</th>
					<th scope="col">Unit</th>
				</tr>
			</thead>
			<tbody>
				{#each rows as point (point.ioa)}
					<tr>
						<td class="common-address">{point.commonAddress}</td>
						<td class="address">{point.ioa}</td>
						<td>{point.label}</td>
						<td>{point.typeId}</td>
						<td>{point.typeId === FLOAT_MEASUREMENT_TYPE_ID ? '32-bit float · M_ME_NC_1' : '—'}</td>
						<td>{point.unit || '—'}</td>
					</tr>
				{/each}
			</tbody>
		</table>
	</div>
{/snippet}

{#snippet alarmTable(rows: Point[], captionId: string, caption: string, showMeaning: boolean)}
	<!-- svelte-ignore a11y_no_noninteractive_tabindex (Enable keyboard scrolling when the table overflows.) -->
	<div class="table-scroll" role="region" aria-labelledby={captionId} tabindex="0">
		<table>
			<caption id={captionId}>{caption}</caption>
			<thead>
				<tr>
					<th scope="col">Common address</th>
					<th scope="col">IOA</th>
					<th scope="col">Alarm</th>
					<th scope="col">Type ID</th>
					<th scope="col">Encoding</th>
					{#if showMeaning}<th scope="col">Meaning when active</th>{/if}
				</tr>
			</thead>
			<tbody>
				{#each rows as point (point.ioa)}
					<tr>
						<td class="common-address">{point.commonAddress}</td>
						<td class="address">{point.ioa}</td>
						<td>{point.label}</td>
						<td>{point.typeId}</td>
						<td>Single point · M_SP_NA_1</td>
						{#if showMeaning}<td>{alarmMeanings[point.ioa] ?? 'The listed alarm is active.'}</td>{/if}
					</tr>
				{/each}
			</tbody>
		</table>
	</div>
{/snippet}

<section class="point-map" aria-labelledby="iec104-point-map-heading">
	<header>
		<div>
			<h3 id="iec104-point-map-heading">Data and point list</h3>
			<p>Read-only IEC 60870-5-104 monitoring points</p>
		</div>
		{#if stringIds.length}
			<label for="iec104-string-id">String ID
				<select id="iec104-string-id" value={stringId} onchange={(event) => selectedAddress = Number(event.currentTarget.value)}>
					{#each stringIds as id (id)}
						<option value={id}>{id}</option>
					{/each}
				</select>
			</label>
		{/if}
	</header>

	<div class="content">
		{#if stringId === undefined}
			<p class="empty">No battery strings are available to publish.</p>
		{:else}
			<div class="explanation">
				<p><strong>How to read this table.</strong> In this BMS, the common address (CA) is the string ID. Use CA and information object address (IOA) together to identify a SCADA point.</p>
				<p>Type 13 measurements are sent as 32-bit floats in the listed units. Type 1 alarms use <code>1</code> for active and <code>0</code> for clear when the value is valid. Quality flags indicate invalid (IV) or no longer current (NT) values.</p>
				<p>Battery Current reports the TC reading before software offset, with positive values for charge and negative values for discharge.</p>
			</div>

			{#if measurements.length}
				{@render measurementTable(measurements, 'iec104-measurement-caption', `String ${stringId} measurement points`)}
			{/if}

			{#if alarms.length}
				{#if measurements.length}<h4>Alarm points</h4>{/if}
				{@render alarmTable(alarms, 'iec104-alarm-caption', `String ${stringId} alarm points`, true)}
			{/if}

			<div class="cell-points">
				<div class="cell-heading">
					<h4>Cell points</h4>
					{#if cellIndex !== undefined}
						<label for="iec104-cell-index">Cell
							<select id="iec104-cell-index" value={cellIndex} onchange={selectCell}>
								{#each cellIndices as index (index)}
									<option value={index}>{index}</option>
								{/each}
							</select>
						</label>
					{/if}
				</div>
				{#if cellIndex !== undefined}
					{#if cellMeasurements.length}
						{@render measurementTable(cellMeasurements, 'iec104-cell-measurement-caption',
							`String ${stringId} · Cell ${cellIndex} measurement points`)}
					{/if}
					{#if cellAlarms.length}
						{@render alarmTable(cellAlarms, 'iec104-cell-alarm-caption',
							`String ${stringId} · Cell ${cellIndex} alarm points`, false)}
					{/if}
				{:else}
					<p class="empty">No cell points are available for this string.</p>
				{/if}
			</div>
		{/if}
	</div>
</section>

<style>
	.point-map { min-width: 0; margin-top: 16px; border: 1px solid #e1e7f0; border-radius: 12px; background: #fff; overflow: hidden; }
	header { display: flex; align-items: center; justify-content: space-between; gap: 16px; padding: 18px 20px; border-bottom: 1px solid #e8edf5; }
	h3 { margin: 0; color: #263858; font-size: 16px; font-weight: 500; }
	header p { margin: 4px 0 0; color: #7b879a; font-size: 13px; }
	label { display: flex; align-items: center; gap: 9px; white-space: nowrap; color: #536078; font-size: 13px; }
	select { min-width: 80px; height: 36px; padding: 0 9px; border: 1px solid #d7dfeb; border-radius: 7px; background: #fff; color: #273853; font: inherit; }
	.content { padding: 18px 20px; }
	.explanation { display: grid; gap: 7px; margin: 0 0 16px; padding: 12px 14px; border-radius: 8px; background: #f7f9fc; color: #61708a; font-size: 13px; line-height: 1.55; }
	.explanation p { margin: 0; }
	.explanation strong { color: #40516d; font-weight: 500; }
	code { padding: 2px 4px; border-radius: 4px; background: #f1f4f9; color: #31415c; }
	h4 { margin: 24px 0 12px; color: #263858; font-size: 14px; font-weight: 500; }
	.cell-points { display: grid; gap: 12px; margin-top: 24px; min-width: 0; }
	.cell-heading { display: flex; align-items: center; justify-content: space-between; gap: 12px; }
	.cell-heading h4 { margin: 0; }
	.table-scroll { overflow-x: auto; border: 1px solid #e1e7f0; border-radius: 8px; }
	table { width: 100%; min-width: 780px; border-collapse: collapse; text-align: left; font-size: 13px; }
	caption { padding: 10px 12px; background: #f7f9fc; color: #536078; text-align: left; font-weight: 500; }
	th, td { padding: 9px 12px; border-top: 1px solid #e8edf5; }
	th { color: #697993; background: #fafbfe; font-size: 12px; font-weight: 500; }
	td { color: #34445f; }
	.address, .common-address { white-space: nowrap; font-variant-numeric: tabular-nums; }
	.address { color: #2454b6; }
	.common-address { color: #64748b; }
	tbody tr:nth-child(even) { background: #fcfdff; }
	.empty { margin: 0; color: #718096; font-size: 13px; }

	@media (max-width: 680px) {
		header { align-items: flex-start; flex-direction: column; }
		.content { padding: 16px; }
	}
</style>
