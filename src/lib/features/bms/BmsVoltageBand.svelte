<script lang="ts">
    import { voltageRangeText, stringVoltageRangeText } from '$lib/services/voltage-range';
    let { label, center, tolerance, cellCount, effectiveCenter = null, temperature = null, legacyTolerance = null, unavailable = false, showEffective = true }: {
        label: 'Float' | 'Boost'; center: number; tolerance: number | null; cellCount: number;
        effectiveCenter?: number | null; temperature?: number | null; legacyTolerance?: number | null; unavailable?: boolean; showEffective?: boolean;
    } = $props();
</script>

<section class="voltage-band" aria-label={`${label} voltage range`}>
    <header><strong>{label}</strong><span>{tolerance === null ? unavailable ? 'Voltage policy unavailable' : 'Legacy event policy' : 'Center ± tolerance · V/cell @ 25 °C'}</span></header>
    {#if tolerance !== null}
        <div class="values"><b>{Number.isFinite(center) ? center.toFixed(3) : '—'} ± {tolerance.toFixed(3)} V/cell</b><span>{voltageRangeText(center, tolerance)}</span></div>
        <small>Nominal string: {stringVoltageRangeText(center * cellCount, cellCount, tolerance)}</small>
        {#if showEffective}{#if effectiveCenter !== null && temperature !== null}
            <small>At {temperature.toFixed(1)} °C: {stringVoltageRangeText(effectiveCenter, cellCount, tolerance)}</small>
        {:else}<small>Effective range: waiting for processed cell temperature.</small>{/if}{/if}
    {:else if unavailable}<p>The server did not return a complete voltage-range policy.</p>
    {:else if label === 'Float'}<p>Legacy Float: compensated center ± {legacyTolerance?.toFixed(2) ?? '—'} V/string.</p>
    {:else}<p>Legacy Boost: compensated lower threshold, without a configured upper limit.</p>{/if}
</section>

<style>
    .voltage-band{min-width:0;padding:11px 12px;border:1px solid #dfe8f5;border-radius:8px;background:#f7faff;color:#344c70}
    header{display:flex;align-items:baseline;flex-wrap:wrap;gap:5px 10px}header strong{font-size:13px}header span,small{font-size:11px;color:#687e9d}
    .values{display:flex;flex-wrap:wrap;gap:5px 16px;margin:7px 0;font-size:13px}.values b{font-weight:600}small{display:block;line-height:1.6}p{margin:7px 0 0;font-size:12px;line-height:1.5}
</style>
