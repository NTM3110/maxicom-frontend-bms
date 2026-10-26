<script lang="ts">
	import { onMount } from 'svelte';
	import { notifyBmsKeyboard } from '$lib/services/bms-api';
	import { attachKioskKeyboard } from '$lib/services/kiosk-keyboard';

	let { children } = $props();
	onMount(() => attachKioskKeyboard(notifyBmsKeyboard));
</script>

<svelte:head>
	<title>MAXiCom</title>
	<meta name="description" content="MAXiCom energy management platform" />
</svelte:head>

{@render children()}
