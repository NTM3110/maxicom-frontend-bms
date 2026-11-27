import type { BmsAlarmOccurrence } from './bms-api';

/** Ignore malformed module IDs while accepting older API responses without lists. */
export function decodeModuleIndices(value: unknown): number[] {
    return Array.isArray(value) ? [...new Set(value.filter((item): item is number =>
        typeof item === 'number' && Number.isInteger(item) && item >= 1 && item <= 200))].sort((a, b) => a - b) : [];
}

export function occurrenceModuleIndices(occurrence: Pick<BmsAlarmOccurrence, 'cellIndex' | 'affectedCellIndices'>): number[] {
    const indices = decodeModuleIndices(occurrence.affectedCellIndices);
    return indices.length ? indices : decodeModuleIndices([occurrence.cellIndex]);
}

export function moduleRanges(value: readonly number[]): string {
    const indices = decodeModuleIndices(value);
    const ranges: string[] = [];
    for (let i = 0; i < indices.length; i++) {
        const first = indices[i];
        let last = first;
        while (indices[i + 1] === last + 1) last = indices[++i];
        ranges.push(first === last ? String(first) : `${first}–${last}`);
    }
    return ranges.join(', ');
}
