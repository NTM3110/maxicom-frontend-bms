<script lang="ts">
    import Panel from './BmsPanel.svelte';
    import { historyTime } from '$lib/services/bms-monitoring-history';
    import { changeFieldLabel, listBmsChangeHistory, type BmsChangeAction, type BmsChangeScope } from '$lib/services/bms-change-history';

    let { scope, refresh = 0 }: { scope: BmsChangeScope; refresh?: number } = $props();
    let historyState = $state<
        { loading: true } |
        { loading: false; entries: BmsChangeAction[]; error?: string }
    >({ loading: true });
    let retry = $state(0);

    $effect(() => {
        const selection = scope;
        void refresh;
        void retry;
        let visible = true;
        historyState = { loading: true };
        void listBmsChangeHistory(selection).then(
            (entries) => { if (visible) historyState = { loading: false, entries }; },
            (cause: unknown) => {
                if (visible) historyState = {
                    loading: false,
                    entries: [],
                    error: cause instanceof Error && cause.message ? cause.message : 'Unable to load change history.'
                };
            }
        );
        return () => { visible = false; };
    });

    function formatValue(value: string | number | boolean | null) {
        if (value === null) return '—';
        if (value === '') return '(empty)';
        return String(value);
    }
</script>

<Panel title={scope.kind === 'alarm' ? 'Alarm policy change history' : 'Asset change history'}>
    {#if historyState.loading}
        <p role="status">Loading changes…</p>
    {:else if historyState.error}
        <div class="error">
            <p role="alert">{historyState.error}</p>
            <button type="button" onclick={() => retry++}>Retry</button>
        </div>
    {:else if !historyState.entries.length}
        <p>No changes recorded.</p>
    {:else}
        <ul class="actions">
            {#each historyState.entries as entry (entry.actionId)}
                <li>
                    <div class="record">
                        <time datetime={entry.recordedAt}>{historyTime(entry.recordedAt)}</time>
                        {#if entry.actorName}<span>{entry.actorName}</span>{/if}
                    </div>
                    <table aria-label="Changed fields">
                        <thead><tr><th scope="col">Field</th><th scope="col">Previous</th><th scope="col">New</th></tr></thead>
                        <tbody>
                            {#each Object.entries(entry.changes) as [field, change] (field)}
                                <tr><th scope="row">{changeFieldLabel(field)}</th><td>{formatValue(change.old)}</td><td>{formatValue(change.new)}</td></tr>
                            {/each}
                        </tbody>
                    </table>
                </li>
            {/each}
        </ul>
    {/if}
</Panel>

<style>
    p{margin:0;color:#66758c;font-size:13px}
    .error{display:flex;align-items:center;gap:12px;flex-wrap:wrap}
    .error p{color:#b42318}
    button{padding:6px 12px;border:1px solid #cbd8ef;border-radius:7px;background:#fff;color:#1749ad;font:inherit;font-size:13px;cursor:pointer}
    .actions{display:grid;gap:12px;margin:0;padding:0;list-style:none}
    li{border:1px solid #e1e7f0;border-radius:8px;overflow:hidden}
    .record{display:flex;flex-wrap:wrap;gap:6px 16px;padding:9px 12px;background:#f4f7fc;color:#536078;font-size:12px}
    table{width:100%;table-layout:fixed;border-collapse:collapse;color:#40516c;font-size:13px;text-align:left}
    th,td{padding:8px 12px;border-top:1px solid #e7ecf3;overflow-wrap:anywhere;vertical-align:top}
    th{font-weight:550;color:#31415c}
    td{white-space:pre-wrap}
    @media(max-width:550px){th,td{padding:7px}}
</style>
