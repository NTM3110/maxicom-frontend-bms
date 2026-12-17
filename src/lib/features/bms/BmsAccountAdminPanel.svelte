<script lang="ts">
	import { onMount, tick } from 'svelte';
	import { currentAppUser } from '$lib/services/app-auth';
	import { listBmsAccounts, createBmsAccount, updateBmsAccount, deleteBmsAccount, type BmsManagedAccount } from '$lib/services/bms-api';

	const availableRoles = [
		{ value: 'PLATFORM_ADMIN', label: 'Administrator' },
		{ value: 'BMS_OPERATOR', label: 'BMS operator' },
		{ value: 'BMS_VIEWER', label: 'BMS viewer' },
		{ value: 'MAINTENANCE', label: 'Maintenance' }
	];
	const roleLabels = new Map(availableRoles.map(({ value, label }) => [value, label]));

	let accounts = $state<BmsManagedAccount[]>([]);
	let currentUsername = $state<string>();
	let activeAdminCount = $derived(accounts.filter(account => account.enabled && account.roles.includes('PLATFORM_ADMIN')).length);
	let editDialog: HTMLDialogElement;
	let deleteDialog: HTMLDialogElement;
	let mode = $state<'create' | 'edit' | null>(null);
	let editing = $state<BmsManagedAccount | null>(null);
	let deleting = $state<BmsManagedAccount | null>(null);
	let username = $state('');
	let name = $state('');
	let password = $state('');
	let confirmPassword = $state('');
	let roles = $state<string[]>([]);
	let rolesToSave = $derived([
		...roles, ...(editing?.roles.filter(role => !roleLabels.has(role)) ?? [])
	]);
	let enabled = $state(true);
	let pending = $state(false);
	let loading = $state(true);
	let error = $state('');
	let dialogError = $state('');
	let notice = $state('');

	onMount(() => {
		currentUsername = currentAppUser()?.username;
		void load();
	});

	async function load() {
		loading = true;
		error = '';
		try { accounts = await listBmsAccounts(); }
		catch (cause) { error = cause instanceof Error ? cause.message : 'Unable to read accounts.'; }
		finally { loading = false; }
	}

	async function open(account?: BmsManagedAccount) {
		editing = account ?? null;
		mode = account ? 'edit' : 'create';
		username = account?.username ?? '';
		name = account?.name ?? '';
		roles = account ? account.roles.filter(role => roleLabels.has(role)) : ['BMS_VIEWER'];
		enabled = account?.enabled ?? true;
		password = '';
		confirmPassword = '';
		notice = '';
		dialogError = '';
		await tick();
		editDialog.showModal();
	}

	function closeEditor() {
		if (editDialog.open) return;
		mode = null;
		editing = null;
		password = '';
		confirmPassword = '';
	}

	async function save() {
		if (!mode || pending || rolesToSave.length === 0) return;
		if (!editing && !password.trim()) {
			dialogError = 'Enter a password.';
			return;
		}
		if (!editing && password !== confirmPassword) {
			dialogError = 'Passwords do not match.';
			return;
		}
		if (editing?.enabled && !enabled && !confirm(`Disable ${editing.username} and sign out its active sessions?`)) return;
		pending = true;
		dialogError = '';
		try {
			const saved = editing
				? await updateBmsAccount({ id: editing.id, enabled, roles: rolesToSave })
				: await createBmsAccount({ username, name, password, roles: rolesToSave });
			accounts = [...accounts.filter(account => account.id !== saved.id), saved]
				.sort((left, right) => left.username.localeCompare(right.username));
			editDialog.close();
			notice = 'Account saved.';
		} catch (cause) {
			dialogError = cause instanceof Error ? cause.message : 'Unable to save the account.';
		} finally { pending = false; }
	}

	function deletionRestriction(account: BmsManagedAccount) {
		if (account.username === currentUsername) return 'You cannot delete the account you are signed in with.';
		if (activeAdminCount === 1 && account.enabled && account.roles.includes('PLATFORM_ADMIN')) {
			return 'You cannot delete the last active administrator.';
		}
		return undefined;
	}

	function confirmDeletion(account: BmsManagedAccount) {
		if (deletionRestriction(account)) return;
		deleting = account;
		notice = '';
		dialogError = '';
		deleteDialog.showModal();
	}

	async function removeAccount() {
		if (!deleting || pending || deletionRestriction(deleting)) return;
		const { id, username } = deleting;
		pending = true;
		dialogError = '';
		try {
			await deleteBmsAccount(id);
			deleteDialog.close();
			accounts = accounts.filter(account => account.id !== id);
			notice = `${username} was deleted.`;
		} catch (cause) {
			dialogError = cause instanceof Error ? cause.message : 'Unable to delete the account.';
		} finally { pending = false; }
	}

	function accountRoleLabels(assigned: string[]) {
		return assigned.flatMap(role => roleLabels.get(role) ?? []).join(', ') || '—';
	}
</script>

<section aria-labelledby="account-management-title" data-idle-return-blocked={!!mode || !!deleting || pending}>
	<header>
		<h2 id="account-management-title">Manage accounts</h2>
		<button type="button" class="primary" disabled={loading || pending} onclick={() => open()}>Add account</button>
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
						<td>{accountRoleLabels(account.roles)}</td><td>{account.enabled ? 'Active' : 'Disabled'}</td>
						<td>
							<div class="row-actions">
								<button type="button" disabled={pending} onclick={() => open(account)}>Edit</button>
								<button type="button" class="danger" disabled={pending || !!deletionRestriction(account)}
									title={deletionRestriction(account)} onclick={() => confirmDeletion(account)}>Delete</button>
							</div>
						</td>
					</tr>
				{/each}
			</tbody>
		</table>
	{:else if error}
		<button type="button" onclick={load}>Retry</button>
	{/if}
	<dialog bind:this={editDialog} aria-labelledby="account-editor-title" onclose={closeEditor}
		oncancel={event => { if (pending) event.preventDefault(); }}>
		<h3 id="account-editor-title">{editing ? `Edit ${editing.username}` : 'Add account'}</h3>
		{#if mode}
			<form onsubmit={event => { event.preventDefault(); void save(); }}>
				<fieldset class="fields" disabled={pending}>
					{#if !editing}
						<label class="field">Username <input bind:value={username} maxlength="128" autocomplete="off" required /></label>
						<label class="field">Name <input bind:value={name} maxlength="160" required /></label>
						<label class="field">Password <input type="password" bind:value={password} autocomplete="new-password" required /></label>
						<label class="field">Confirm password <input type="password" bind:value={confirmPassword} autocomplete="new-password" required /></label>
					{:else}
						<label><input type="checkbox" bind:checked={enabled} /> Active</label>
					{/if}
					<fieldset class="roles">
						<legend>Roles</legend>
						{#each availableRoles as role (role.value)}
							<label><input type="checkbox" bind:group={roles} value={role.value} /> {role.label}</label>
						{/each}
					</fieldset>
				</fieldset>
				{#if dialogError}<p role="alert">{dialogError}</p>{/if}
				<div class="actions">
					<button type="button" disabled={pending} onclick={() => editDialog.close()}>Cancel</button>
					<button type="submit" class="primary" disabled={pending || !rolesToSave.length}>
						{pending ? 'Saving…' : editing ? 'Save changes' : 'Create account'}
					</button>
				</div>
			</form>
		{/if}
	</dialog>
	<dialog bind:this={deleteDialog} aria-labelledby="account-delete-title" aria-describedby="account-delete-description"
		onclose={() => { if (!deleteDialog.open) deleting = null; }} oncancel={event => { if (pending) event.preventDefault(); }}>
		<h3 id="account-delete-title">Delete account?</h3>
		<p id="account-delete-description">Delete <strong>{deleting?.username}</strong> and sign out its active sessions?</p>
		{#if deleting && dialogError}<p role="alert">{dialogError}</p>{/if}
		<div class="actions">
			<button type="button" disabled={pending} onclick={() => deleteDialog.close()}>Cancel</button>
			<button type="button" class="danger confirm-delete" disabled={pending} onclick={removeAccount}>{pending ? 'Deleting…' : 'Delete account'}</button>
		</div>
	</dialog>
</section>

<style>
	section { margin-top: 20px; padding: 20px; background: white; border: 1px solid #e1e7f0; border-radius: 10px; color: #253854; }
	header, .actions, .row-actions { display: flex; align-items: center; flex-wrap: wrap; gap: 10px; }
	header { justify-content: space-between; }
	h2, h3 { margin: 0; }
	button { padding: 7px 12px; color: #1749ad; border: 1px solid #c9d7ed; border-radius: 7px; background: #f5f8ff; cursor: pointer; }
	button:disabled { opacity: .6; cursor: default; }
	button.primary { color: #fff; border-color: #1749ad; background: #1749ad; }
	button.danger { color: #a52b29; border-color: #f0cdcb; background: #fff6f5; }
	button.confirm-delete { color: #fff; border-color: #b42318; background: #b42318; }
	table { width: 100%; border-collapse: collapse; margin-block: 12px; }
	th, td { padding: 8px; border-bottom: 1px solid #e1e7f0; text-align: left; }
	dialog { box-sizing: border-box; width: min(520px, calc(100% - 32px)); padding: 24px; border: 1px solid #dfe6f0; border-radius: 12px; color: #40516f; box-shadow: 0 16px 48px #172b4d33; }
	dialog::backdrop { background: #172b4d66; }
	dialog h3 { color: #172b4d; font-size: 19px; }
	dialog p { font-size: 14px; line-height: 1.6; }
	form, .fields { display: grid; gap: 12px; }
	form { margin-top: 18px; }
	.fields { min-width: 0; margin: 0; padding: 0; border: 0; }
	.roles { display: grid; gap: 8px; border: 1px solid #d7e1ef; border-radius: 7px; }
	label { display: flex; align-items: center; gap: 8px; }
	.field { display: grid; gap: 6px; color: #536078; font-size: 13px; }
	.field input { box-sizing: border-box; width: 100%; height: 40px; padding: 0 11px; border: 1px solid #d7dfeb; border-radius: 7px; color: #273853; font: inherit; }
	.actions { justify-content: end; margin-top: 8px; }
	[role=alert] { color: #a52b29; }
</style>
