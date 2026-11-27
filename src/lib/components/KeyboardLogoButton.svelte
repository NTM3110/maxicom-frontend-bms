<script lang="ts">
	import type { Snippet } from 'svelte';
	import { forceOpenKioskKeyboard } from '$lib/services/kiosk-keyboard';
	let { children, enabled = true }: { children: Snippet; enabled?: boolean } = $props();
	let pending = $state(false);
	let error = $state('');
	async function openKeyboard() {
		if (pending || !enabled) return;
		pending = true;
		error = '';
		try { await forceOpenKioskKeyboard(); }
		catch (cause) { error = cause instanceof Error ? cause.message : 'Unable to open the device keyboard.'; }
		finally { pending = false; }
	}
</script>

{#if enabled}
	<button class="keyboard-logo" type="button" data-keyboard-force-open
		aria-label={pending ? 'Opening on-screen keyboard' : 'Open on-screen keyboard'}
		title="Open the device on-screen keyboard" aria-busy={pending} disabled={pending} onclick={openKeyboard}>
		{@render children()}
	</button>
	{#if error}<span class="keyboard-error" role="alert">{error}</span>{/if}
{:else}
	{@render children()}
{/if}

<style>
	.keyboard-logo { display:grid;place-items:center;max-width:100%;padding:0;border:0;background:transparent;cursor:pointer;font:inherit; }
	.keyboard-logo:focus-visible { outline:2px solid #1749ad;outline-offset:5px;border-radius:4px; }
	.keyboard-logo:disabled { cursor:wait;opacity:.65; }
	.keyboard-error { position:fixed;left:16px;bottom:16px;z-index:1000;display:block;max-width:min(360px,calc(100vw - 32px));padding:10px 14px;border:1px solid #f3c4c0;border-radius:8px;background:#fff4f2;color:#b42318;font-size:13px;line-height:1.4;overflow-wrap:anywhere; }
</style>
