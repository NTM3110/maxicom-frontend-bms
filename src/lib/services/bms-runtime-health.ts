import { bmsRpc, getBmsDashboardSnapshot, type BmsDashboardItem } from './bms-api';
import { MAX_STRING_CELLS } from './bms-string-limits';

export type BmsRuntimeHealth = {
    expectedCellCount: number;
    componentsReady: boolean;
    readyTaComponentIndices: number[];
    tcComponentReady: boolean;
    availableTaCount: number;
    tcDataState: 'PENDING' | 'AVAILABLE' | 'UNAVAILABLE';
    snapshotSequence: number | null;
    snapshotCapturedAt: number | null;
};
export type BmsHealthDashboardItem = BmsDashboardItem & { runtimeHealth: BmsRuntimeHealth | null };
export function decodeRuntimeHealth(value: unknown): BmsRuntimeHealth | null {
    if (!value || typeof value !== 'object') return null;
    const health = value as Record<string, unknown>;
    if (!Number.isInteger(health.expectedCellCount) || Number(health.expectedCellCount) < 1 || Number(health.expectedCellCount) > MAX_STRING_CELLS
        || typeof health.componentsReady !== 'boolean' || typeof health.tcComponentReady !== 'boolean'
        || !Array.isArray(health.readyTaComponentIndices) || !Number.isInteger(health.availableTaCount)
        || Number(health.availableTaCount) < 0 || Number(health.availableTaCount) > Number(health.expectedCellCount)
        || !['PENDING', 'AVAILABLE', 'UNAVAILABLE'].includes(String(health.tcDataState))) return null;
    const expectedCellCount = Number(health.expectedCellCount);
    if (!health.readyTaComponentIndices.every(index => Number.isInteger(index) && index >= 1 && index <= expectedCellCount)
        || new Set(health.readyTaComponentIndices).size !== health.readyTaComponentIndices.length
        || health.componentsReady !== (health.readyTaComponentIndices.length === expectedCellCount && health.tcComponentReady)
        || !(health.snapshotSequence === null || Number.isInteger(health.snapshotSequence) && Number(health.snapshotSequence) > 0)
        || !(health.snapshotCapturedAt === null || typeof health.snapshotCapturedAt === 'number' && Number.isFinite(health.snapshotCapturedAt))) return null;
    return {
        expectedCellCount, componentsReady: health.componentsReady,
        readyTaComponentIndices: [...health.readyTaComponentIndices], tcComponentReady: health.tcComponentReady,
        availableTaCount: Number(health.availableTaCount),
        tcDataState: health.tcDataState === 'AVAILABLE' ? 'AVAILABLE' : health.tcDataState === 'PENDING' ? 'PENDING' : 'UNAVAILABLE',
        snapshotSequence: health.snapshotSequence === null ? null : Number(health.snapshotSequence),
        snapshotCapturedAt: health.snapshotCapturedAt === null ? null : Number(health.snapshotCapturedAt)
    };
}
export async function getBmsRuntimeHealth(stringIndex: number): Promise<BmsRuntimeHealth | null> {
    const result = await bmsRpc<{ health?: unknown }>('bms.strings.runtimeHealth', { stringIndex });
    return decodeRuntimeHealth(result.health);
}
export async function getBmsHealthDashboardSnapshot(): Promise<BmsHealthDashboardItem[]> {
    const rows = await getBmsDashboardSnapshot();
    return Promise.all(rows.map(async row => ({ ...row,
        runtimeHealth: await getBmsRuntimeHealth(row.config.stringIndex).catch(() => null)
    })));
}
