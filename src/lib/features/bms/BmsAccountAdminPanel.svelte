<script lang="ts">
	import { onMount } from 'svelte';
	import { listBmsAccounts, createBmsAccount, updateBmsAccount, type BmsManagedAccount } from '$lib/services/bms-api';

	const availableRoles = [
		{ value: 'PLATFORM_ADMIN', label: 'Administrator' },
		{ value: 'BMS_OPERATOR', label: 'BMS operator' },
		{ value: 'BMS_VIEWER', label: 'BMS viewer' },
		{ value: 'MAINTENANCE', label: 'Maintenance' },
		{ value: 'RTS_OPERATOR', label: 'RTS operator' },
		{ value: 'BESS_OPERATOR', label: 'BESS operator' },
		{ value: 'BESS_VIEWER', label: 'BESS viewer' }
	];

	let accounts = $state<BmsManagedAccount[]>([]);
	let mode = $state<'create' | 'edit' | null>(null);
	let editing = $state<BmsManagedAccount | null>(null);
	let username = $state('');
	let name = $state('');
	let password = $state('');
	let roles = $state<string[]>([]);
	let enabled = $state(true);
	let pending = $state(false);
	let loading = $state(true);
	let error = $state('');
	let notice = $state('');

	onMount(() => { void load(); });

	async function load() {
		loading = true;
		error = '';
		try { accounts = await listBmsAccounts(); }
		catch (cause) { error = cause instanceof Error ? cause.message : 'Unable to read accounts.'; }
		finally { loading = false; }
	}

	function open(account?: BmsManagedAccount) {
		editing = account ?? null;
		mode = account ? 'edit' : 'create';
		username = account?.username ?? '';
		name = account?.name ?? '';
		roles = account ? [...account.roles] : ['BMS_VIEWER'];
		enabled = account?.enabled ?? true;
		password = '';
		notice = '';
		error = '';
	}

	async function save() {
		if (!mode || pending || roles.length === 0) return;
		if (editing?.enabled && !enabled && !confirm(`Disable ${editing.username} and sign out its active sessions?`)) return;
		pending = true;
		error = '';
		try {
			const saved = editing
				? await updateBmsAccount({ id: editing.id, enabled, roles })
				: await createBmsAccount({ username, name, password, roles });
			accounts = [...accounts.filter(account => account.id !== saved.id), saved]
				.sort((left, right) => left.username.localeCompare(right.username));
			mode = null;
			editing = null;
			password = '';
			notice = 'Account saved.';
		} catch (cause) {
			error = cause instanceof Error ? cause.message : 'Unable to save the account.';
		} finally { pending = false; }
	}

	function roleLabel(value: string) {
		return availableRoles.find(role => role.value === value)?.label ?? value;
	}
</script>

<section aria-labelledby="account-management-title" data-idle-return-blocked={!!mode || pending}>
	<header>
		<h2 id="account-management-title">Manage accounts</h2>
		<button type="button" disabled={loading || pending || !!mode} onclick={() => open()}>Add account</button>
	</header>
	{#if notice}<p role="status">{notice}</p>{/if}
	{#if error}<p role="alert">{error}</p>{/if}
	{#if loading}
		<p>Loading accounts…</p>
	{:else if accounts.length}
		<table>
			<thead><tr><th scope="col">Username</th><th scope="col">Name</th><th scope="col">Roles</th><th scope="col">Status</th><th scope="col">Actions</th></tr></thead>
			<tbody>
				{#each accounts as account (account.id)}
					<tr>
						<td>{account.username}</td><td>{account.name}</td>
						<td>{account.roles.map(roleLabel).join(', ')}</td><td>{account.enabled ? 'Active' : 'Disabled'}</td>
						<td><button type="button" disabled={pending || !!mode} onclick={() => open(account)}>Edit</button></td>
					</tr>
				{/each}
			</tbody>
		</table>
	{:else if error}
		<button type="button" onclick={load}>Retry</button>
	{/if}
	{#if mode}
		<form onsubmit={(event) => { event.preventDefault(); void save(); }}>
			<h3>{editing ? `Edit ${editing.username}` : 'New account'}</h3>
			{#if !editing}
				<label>Username <input bind:value={username} maxlength="128" autocomplete="off" required disabled={pending} /></label>
				<label>Name <input bind:value={name} maxlength="160" required disabled={pending} /></label>
				<label>Password <input type="password" bind:value={password} autocomplete="new-password" required disabled={pending} /></label>
			{:else}
				<label><input type="checkbox" bind:checked={enabled} disabled={pending} /> Active</label>
			{/if}
			<fieldset disabled={pending}>
				<legend>Roles</legend>
				{#each availableRoles as role (role.value)}
					<label><input type="checkbox" bind:group={roles} value={role.value} /> {role.label}</label>
				{/each}
			</fieldset>
			<div class="actions">
				<button type="submit" disabled={pending || !roles.length}>{pending ? 'Saving…' : 'Save'}</button>
				<button type="button" disabled={pending} onclick={() => { mode = null; password = ''; error = ''; }}>Cancel</button>
			</div>
		</form>
	{/if}
</section>

<style>
	section { margin-top: 20px; padding: 20px; background: white; border: 1px solid #e1e7f0; border-radius: 10px; color: #253854; }
	header, .actions { display: flex; align-items: center; gap: 12px; }
	header { justify-content: space-between; }
	h2, h3 { margin: 0; }
	button { padding: 7px 12px; color: #1749ad; border: 1px solid #c9d7ed; border-radius: 7px; background: #f5f8ff; cursor: pointer; }
	button:disabled { opacity: .6; cursor: default; }
	table { width: 100%; border-collapse: collapse; margin-block: 12px; }
	th, td { padding: 8px; border-bottom: 1px solid #e1e7f0; text-align: left; }
	form { display: grid; gap: 12px; margin-top: 18px; justify-items: start; }
	fieldset { display: grid; gap: 8px; border: 1px solid #d7e1ef; border-radius: 7px; }
	label { display: flex; align-items: center; gap: 8px; }
	input:not([type=checkbox]) { padding: 7px; border: 1px solid #d7e1ef; border-radius: 5px; }
	[role=alert] { color: #a52b29; }
</style>
