<script lang="ts">
    import { KeyRound, Save } from '@lucide/svelte';
    import { changeBmsPassword, hasBmsSession } from '$lib/services/bms-api';
    import PasswordField from './PasswordField.svelte';

    let dialog: HTMLDialogElement;
    let dialogOpen = $state(false);
    let oldPassword = $state('');
    let newPassword = $state('');
    let confirmPassword = $state('');
    let showOld = $state(false);
    let showNew = $state(false);
    let showConfirm = $state(false);
    let saving = $state(false);
    let error = $state('');
    let notice = $state('');

    function openPasswordDialog() {
        notice = '';
        dialogOpen = true;
        dialog.showModal();
    }

    function resetPasswordForm() {
        dialogOpen = false;
        oldPassword = '';
        newPassword = '';
        confirmPassword = '';
        showOld = false;
        showNew = false;
        showConfirm = false;
        error = '';
    }

    async function submit(event: SubmitEvent) {
        event.preventDefault();
        if (saving) return;
        if (!oldPassword.trim()) {
            error = 'Old password is required.';
            return;
        }
        if (!newPassword.trim()) {
            error = 'Enter a new password.';
            return;
        }
        if (newPassword !== confirmPassword) {
            error = 'Passwords do not match.';
            return;
        }
        if (!hasBmsSession()) {
            error = 'Sign in to change your password.';
            return;
        }
        error = '';
        saving = true;
        try {
            await changeBmsPassword(oldPassword, newPassword);
            dialog.close();
            notice = 'Password changed. Please sign in again.';
        } catch (cause) {
            error = cause instanceof Error ? cause.message : 'Failed to change password.';
        } finally {
            saving = false;
        }
    }
</script>

<section class="page" data-idle-return-blocked={dialogOpen || saving}>
    <h2><KeyRound size={23} /> Account Settings</h2>
    {#if notice}<p class="notice" role="status">{notice}</p>{/if}
    <div class="card">
        <button type="button" class="primary" onclick={openPasswordDialog}><KeyRound size={16} /> Change password</button>
    </div>
    <dialog bind:this={dialog} aria-labelledby="change-password-title" onclose={resetPasswordForm}
        oncancel={event => { if (saving) event.preventDefault(); }}>
        <h3 id="change-password-title">Change password</h3>
        <form onsubmit={submit}>
            <fieldset disabled={saving}>
                <PasswordField label="Old password" bind:value={oldPassword} bind:visible={showOld} />
                <PasswordField label="New password" bind:value={newPassword} bind:visible={showNew} />
                <PasswordField label="Confirm new password" bind:value={confirmPassword} bind:visible={showConfirm} />
            </fieldset>
            {#if error}<p class="error" role="alert">{error}</p>{/if}
            <div class="actions">
                <button type="button" disabled={saving} onclick={() => dialog.close()}>Cancel</button>
                <button type="submit" class="primary" disabled={saving}><Save size={16} /> {saving ? 'Saving…' : 'Save changes'}</button>
            </div>
        </form>
    </dialog>
</section>

<style>
    h2 { display: flex; align-items: center; gap: 9px; margin: 0 0 18px; color: #172b4d; font-size: 24px; font-weight: 500; }
    .card { max-width: 610px; padding: 16px 19px; border: 1px solid #e1e7f0; border-radius: 11px; background: #fff; }
    dialog { box-sizing: border-box; width: min(520px, calc(100% - 32px)); padding: 24px; border: 1px solid #dfe6f0; border-radius: 12px; color: #40516f; box-shadow: 0 16px 48px #172b4d33; }
    dialog::backdrop { background: #172b4d66; }
    h3 { margin: 0; color: #172b4d; font-size: 19px; }
    form, fieldset { display: grid; gap: 16px; }
    form { margin-top: 18px; }
    fieldset { min-width: 0; margin: 0; padding: 0; border: 0; }
    .actions { display: flex; justify-content: end; flex-wrap: wrap; gap: 10px; }
    button { display: inline-flex; align-items: center; justify-content: center; gap: 7px; padding: 7px 12px; color: #1749ad; border: 1px solid #c9d7ed; border-radius: 7px; background: #f5f8ff; cursor: pointer; }
    button.primary { color: #fff; border-color: #1749ad; background: #1749ad; }
    button:disabled { opacity: .6; cursor: default; }
    .notice, .error { max-width: 610px; margin: 0 0 13px; padding: 10px 12px; border-radius: 8px; font-size: 13px; }
    .notice { color: #28784e; background: #f2fbf5; border: 1px solid #cae7d5; }
    .error { margin: 0; color: #b42318; background: #fff1f0; border: 1px solid #f3cac6; }
</style>
