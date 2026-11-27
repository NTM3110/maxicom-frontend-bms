<script lang="ts">
    import { moduleRanges } from '$lib/services/bms-alarm-modules';
    let { indices = [], label = 'Affected modules' }: { indices?: readonly number[]; label?: string } = $props();
</script>

<div class="module-list">
    <span title={indices.join(', ')}>{#if indices.length}{label} ({indices.length}): {moduleRanges(indices)}{:else}{label}: Specific modules not identified{/if}</span>
    {#if indices.length > 12}
        <details><summary>Full module list</summary><p>{indices.join(', ')}</p></details>
    {/if}
</div>

<style>
    .module-list { min-width: 0; margin: 8px 0; color: #40516f; font-size: 13px; overflow-wrap: anywhere; }
    .module-list details { margin-top: 4px; border: 0; }
    .module-list summary { padding: 0; cursor: pointer; color: #1749ad; }
    .module-list p { margin: 6px 0 0; color: #718096; }
</style>
