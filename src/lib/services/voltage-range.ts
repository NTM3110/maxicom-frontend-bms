/** Voltage centers and half-widths are V/cell at the fixed 25 °C reference. */
export const DEFAULT_VOLTAGE_TOLERANCE_V = 0.1;
export type VoltageKind = 'float' | 'boost';
export type EventVoltageConfiguration = {
    floatVoltageTolerancePerCellV?: number | null;
    boostVoltageTolerancePerCellV?: number | null;
};

export function voltageRangeError(center: number, tolerance: number): string | null {
    if (!Number.isFinite(center) || center <= 0) return 'Center must be a finite positive voltage.';
    if (!Number.isFinite(tolerance) || tolerance < 0) return 'Tolerance must be finite and zero or greater.';
    if (center - tolerance <= 0) return 'Center minus tolerance must be greater than zero.';
    return null;
}

/** Missing string fields use the server's new default; invalid supplied fields are rejected. */
export function stringVoltageTolerance(value: unknown): number {
    if (value === undefined) return DEFAULT_VOLTAGE_TOLERANCE_V;
    if (typeof value !== 'number' || !Number.isFinite(value) || value < 0) throw new Error('Invalid string voltage tolerance.');
    return value;
}

export function eventVoltageMode(configuration: EventVoltageConfiguration): 'RANGE' | 'LEGACY' | 'UNAVAILABLE' {
    const values = [configuration.floatVoltageTolerancePerCellV, configuration.boostVoltageTolerancePerCellV];
    if (values.every(value => value === null || value === undefined)) return 'LEGACY';
    return values.every(value => typeof value === 'number' && Number.isFinite(value) && value >= 0) ? 'RANGE' : 'UNAVAILABLE';
}

/** Never reinterpret the legacy event floatVoltageToleranceV (V/string) as V/cell. */
export function eventVoltageTolerance(configuration: EventVoltageConfiguration, kind: VoltageKind): number | null {
    if (eventVoltageMode(configuration) !== 'RANGE') return null;
    return (kind === 'float' ? configuration.floatVoltageTolerancePerCellV : configuration.boostVoltageTolerancePerCellV) ?? null;
}

export function voltageRangeText(center: number, tolerance: number): string {
    if (voltageRangeError(center, tolerance)) return '—';
    return `${(center - tolerance).toFixed(3)}–${(center + tolerance).toFixed(3)} V/cell`;
}

export function stringVoltageRangeText(effectiveCenter: number | null, cellCount: number, tolerancePerCell: number | null): string {
    if (effectiveCenter === null || !Number.isFinite(effectiveCenter) || !Number.isInteger(cellCount) || cellCount < 1 || tolerancePerCell === null || !Number.isFinite(tolerancePerCell) || tolerancePerCell < 0) return '—';
    const tolerance = tolerancePerCell * cellCount;
    return `${(effectiveCenter - tolerance).toFixed(2)}–${(effectiveCenter + tolerance).toFixed(2)} V/string`;
}
