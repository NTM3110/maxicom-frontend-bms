<script lang="ts">
	import { onMount } from 'svelte';
	import { notifyBmsKeyboard, forceOpenBmsKeyboard } from '$lib/services/bms-api';
	import { attachKioskKeyboard } from '$lib/services/kiosk-keyboard';

	let { children } = $props();
	onMount(() => attachKioskKeyboard(notifyBmsKeyboard, forceOpenBmsKeyboard));
</script>

<svelte:head>
	<title>MAXiCom</title>
	<meta name="description" content="MAXiCom energy management platform" />
</svelte:head>

{@render children()}
