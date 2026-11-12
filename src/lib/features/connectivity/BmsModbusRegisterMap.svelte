<script lang="ts">
	import type { BmsModbusRegisterMap } from '$lib/services/bms-api';

	let { map }: { map: BmsModbusRegisterMap } = $props();
	let stringId = $state(1);

	function address(relativeAddress: number) {
		return stringId * map.stringStride + relativeAddress;
	}

	function offset(relativeAddress: number) {
		return address(relativeAddress) - 1;
	}

	function range(start: number, count: number, resolve: (relativeAddress: number) => number) {
		const first = resolve(start);
		const last = resolve(start + count - 1);
		return first === last ? `${first}` : `${first}–${last}`;
	}

	let cellId = $state(1);
	let cellBase = $derived(map.firstCellRelativeAddress == null || map.registersPerCell == null
		? null
		: map.firstCellRelativeAddress + (cellId - 1) * map.registersPerCell);

	function bitMask(bit: number) {
		return `0x${(1 << bit).toString(16).padStart(4, '0').toUpperCase()}`;
	}
</script>

<section class="register-map" aria-labelledby="register-map-title">
	<header>
		<div>
			<h3 id="register-map-title">Data and register list</h3>
			<p>Read-only FC{map.functionCode} Input Registers · contract v{map.version}</p>
		</div>
		<label for="register-string-id">String ID
			<select id="register-string-id" bind:value={stringId}>
				{#each Array.from({ length: map.maxStringId }, (_, index) => index + 1) as id}
					<option value={id}>{id}</option>
				{/each}
			</select>
		</label>
	</header>

	<div class="content">
		<div class="explanation">
			<p><strong>How to read this table.</strong> Reference addresses are one-based labels. The FC4 request uses the zero-based offset shown beside them, so <code>offset = reference − 1</code>.</p>
			<p>Each measurement occupies two consecutive 16-bit Input Registers and forms one signed 32-bit two's-complement value. The high word comes first. Convert it with <code>engineering value = signed raw ÷ scale</code>.</p>
		</div>
		<div class="table-scroll">
			<table>
				<caption>String {stringId} measurement registers</caption>
				<thead><tr><th scope="col">Reference address</th><th scope="col">FC4 offset</th><th scope="col">Data</th><th scope="col">Encoding</th><th scope="col">Raw conversion</th><th scope="col">Unit</th></tr></thead>
				<tbody>
					{#each map.measurements as measurement (measurement.relativeAddress)}
						<tr>
							<td class="address">{range(measurement.relativeAddress, measurement.registerCount, address)}</td>
							<td class="offset">{range(measurement.relativeAddress, measurement.registerCount, offset)}</td>
							<td>{measurement.label}</td>
							<td>{measurement.type === 'SIGNED_32' ? 'Signed 32-bit · MSW first' : measurement.type}</td>
							<td><code>raw ÷ {measurement.scale}</code></td>
							<td>{measurement.unit}</td>
						</tr>
					{/each}
				</tbody>
			</table>
		</div>
		<div class="examples">
			<p><strong>Voltage example</strong><span>raw <code>23128</code> ÷ <code>100</code> = <code>231.28 V</code></span></p>
			<p><strong>Current example</strong><span>raw <code>-157</code> ÷ <code>10</code> = <code>-15.7 A</code></span></p>
		</div>
		<p class="note">Signed raw value <code>{map.unavailableS32}</code> means unavailable and must not be displayed as a measurement. Measurement 2 uses Midpoint Voltage (Left).</p>

		<h4>Alarm registers</h4>
		<div class="table-scroll">
			<table>
				<caption>String {stringId} alarm masks</caption>
				<thead><tr><th scope="col">Reference address</th><th scope="col">FC4 offset</th><th scope="col">Register</th><th scope="col">Encoding</th><th scope="col">Meaning</th></tr></thead>
				<tbody>
					<tr><td class="address">{address(map.alarmActiveRelativeAddress)}</td><td class="offset">{offset(map.alarmActiveRelativeAddress)}</td><td>Alarm Active Mask</td><td>Unsigned 16-bit bitmask</td><td>1 = alarm active, when its validity bit is 1</td></tr>
					<tr><td class="address">{address(map.alarmValidityRelativeAddress)}</td><td class="offset">{offset(map.alarmValidityRelativeAddress)}</td><td>Alarm Validity Mask</td><td>Unsigned 16-bit bitmask</td><td>1 = alarm evaluation available</td></tr>
				</tbody>
			</table>
		</div>
		<div class="table-scroll alarm-bits">
			<table>
				<caption>Bit positions shared by both alarm masks</caption>
				<thead><tr><th scope="col">Bit</th><th scope="col">Mask</th><th scope="col">Alarm</th></tr></thead>
				<tbody>
					{#each map.alarmBits as alarm (alarm.bit)}
						<tr><td>{alarm.bit}</td><td class="address">{bitMask(alarm.bit)}</td><td>{alarm.label}</td></tr>
					{/each}
				</tbody>
			</table>
		</div>
		<p class="note">If a validity bit is 0, ignore the matching active bit. Both masks are 0 when no monitoring frame is available; bits 12–15 are unused.</p>
		{#if map.stringSiStateRelativeAddress && map.stringSiValidityRelativeAddress && map.configuredCellCountRelativeAddress}
			<h4>String and collector signals</h4>
			<div class="table-scroll"><table>
				<thead><tr><th scope="col">Reference</th><th scope="col">FC4 offset</th><th scope="col">U16 value</th></tr></thead>
				<tbody>
					<tr><td>{address(map.stringSiStateRelativeAddress)}</td><td>{offset(map.stringSiStateRelativeAddress)}</td><td>Signal state bits</td></tr>
					<tr><td>{address(map.stringSiValidityRelativeAddress)}</td><td>{offset(map.stringSiValidityRelativeAddress)}</td><td>Signal validity bits</td></tr>
					<tr><td>{address(map.configuredCellCountRelativeAddress)}</td><td>{offset(map.configuredCellCountRelativeAddress)}</td><td>Configured cell count</td></tr>
				</tbody>
			</table></div>
			<p class="note">Bits 0 and 1 are low and high string voltage. Bit 3 is high ambient temperature. Bits 2 and 4 are reserved for high current and collector faults and currently have validity 0.</p>
		{/if}
		{#if cellBase !== null}
			<h4>Cell registers</h4>
			<label>Cell
				<select bind:value={cellId}>
					{#each Array.from({ length: map.maxCellCount ?? 1 }, (_, index) => index + 1) as id}
						<option value={id}>{id}</option>
					{/each}
				</select>
			</label>
			<div class="table-scroll"><table>
				<thead><tr><th scope="col">Reference</th><th scope="col">FC4 offset</th><th scope="col">Signal</th><th scope="col">Conversion</th></tr></thead>
				<tbody>
					<tr><td>{range(cellBase, 2, address)}</td><td>{range(cellBase, 2, offset)}</td><td>Cell voltage</td><td>S32 ÷ 1000 V</td></tr>
					<tr><td>{range(cellBase + 2, 2, address)}</td><td>{range(cellBase + 2, 2, offset)}</td><td>Cell resistance</td><td>S32 ÷ 1 µΩ</td></tr>
					<tr><td>{range(cellBase + 4, 2, address)}</td><td>{range(cellBase + 4, 2, offset)}</td><td>Cell temperature</td><td>S32 ÷ 10 °C</td></tr>
					<tr><td>{address(cellBase + 6)}</td><td>{offset(cellBase + 6)}</td><td>Cell alarms</td><td>U16 bitmask</td></tr>
				</tbody>
			</table></div>
			<p class="note">Bits 0–3 are low voltage, high voltage, high resistance and high temperature. Bits 8–11 mark whether the corresponding alarm could be evaluated. Read the configured cell count before selecting the cell blocks. FC4 reads are limited to 125 registers per request.</p>
		{/if}
	</div>
</section>

<style>
	.register-map{margin-top:16px;border:1px solid #e1e7f0;border-radius:12px;background:#fff;overflow:hidden}
	header{display:flex;align-items:center;justify-content:space-between;gap:16px;padding:18px 20px;border-bottom:1px solid #e8edf5}
	h3{margin:0;color:#263858;font-size:16px;font-weight:500}
	header p{margin:4px 0 0;color:#7b879a;font-size:13px}
	label{display:flex;align-items:center;gap:9px;white-space:nowrap;color:#536078;font-size:13px}
	select{min-width:80px;height:36px;padding:0 9px;border:1px solid #d7dfeb;border-radius:7px;background:#fff;color:#273853;font:inherit}
	.content{padding:18px 20px}
	.explanation,.note{margin:0 0 16px;color:#61708a;font-size:13px;line-height:1.55}
	.explanation{display:grid;gap:7px;padding:12px 14px;border-radius:8px;background:#f7f9fc}
	.explanation p{margin:0}
	.explanation strong,.examples strong{color:#40516d;font-weight:500}
	.note{margin:12px 0 20px}
	.note:last-child{margin-bottom:0}
	code{padding:2px 4px;border-radius:4px;background:#f1f4f9;color:#31415c}
	.examples{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:10px;margin:12px 0}
	.examples p{display:grid;gap:4px;margin:0;padding:10px 12px;border:1px solid #e1e7f0;border-radius:8px;color:#61708a;font-size:12px}
	h4{margin:24px 0 12px;color:#263858;font-size:14px;font-weight:500}
	.table-scroll{overflow-x:auto;border:1px solid #e1e7f0;border-radius:8px}
	.alarm-bits{margin-top:12px}
	table{width:100%;min-width:780px;border-collapse:collapse;text-align:left;font-size:13px}
	caption{padding:10px 12px;background:#f7f9fc;color:#536078;text-align:left;font-weight:500}
	th,td{padding:9px 12px;border-top:1px solid #e8edf5}
	th{color:#697993;background:#fafbfe;font-size:12px;font-weight:500}
	td{color:#34445f}
	.address{white-space:nowrap;font-variant-numeric:tabular-nums;color:#2454b6}
	.offset{white-space:nowrap;font-variant-numeric:tabular-nums;color:#64748b}
	tbody tr:nth-child(even){background:#fcfdff}
	@media(max-width:680px){header{align-items:flex-start;flex-direction:column}.content{padding:16px}.examples{grid-template-columns:1fr}}
</style>
