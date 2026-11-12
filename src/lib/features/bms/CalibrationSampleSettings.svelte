<script lang="ts">
	import { USED_CONFIG_FIELDS } from '$lib/services/bms-monitoring-history';

	let { settings }: { settings?: Record<string, string | number> } = $props();
	let fields = $derived(USED_CONFIG_FIELDS.filter(({ key }) => settings?.[key] != null));
</script>

<details>
	<summary>Battery string settings used for this sample</summary>
	{#if fields.length > 0}
		<dl>
			{#each fields as { key, label, unit } (key)}
				<div><dt>{label}</dt><dd>{settings?.[key]}{unit ? ` ${unit}` : ''}</dd></div>
			{/each}
		</dl>
	{:else}
		<p>No configuration version was saved for this sample.</p>
	{/if}
</details>

<style>
	details { margin-block: 0.75rem; }
	dl { display: grid; grid-template-columns: repeat(auto-fit, minmax(12rem, 1fr)); gap: 0.75rem; }
	dt { font-size: 0.875rem; }
	dd { margin: 0; font-weight: 600; }
</style>
