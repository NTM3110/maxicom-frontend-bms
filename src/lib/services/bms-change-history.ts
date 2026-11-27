import { bmsRpc } from './bms-api';

type ChangeValue = string | number | boolean | null;
type FieldChange = { old: ChangeValue; new: ChangeValue };

export type BmsChangeAction = {
    actionId: string;
    recordedAt: string;
    actorName: string | null;
    changes: Record<string, FieldChange>;
};

export type BmsChangeScope =
    | { kind: 'asset'; stringIndex?: number }
    | { kind: 'alarm'; stringKey: string };

function isRecord(value: unknown): value is Record<string, unknown> {
    return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function isChangeValue(value: unknown): value is ChangeValue {
    return value === null || typeof value === 'string' || typeof value === 'boolean'
        || (typeof value === 'number' && Number.isFinite(value));
}

function isChangeAction(value: unknown): value is BmsChangeAction {
    if (!isRecord(value) || typeof value.actionId !== 'string' || typeof value.recordedAt !== 'string'
        || (value.actorName !== null && typeof value.actorName !== 'string') || !isRecord(value.changes)) return false;
    const changes = Object.values(value.changes);
    return changes.length > 0 && changes.every(change =>
        isRecord(change) && isChangeValue(change.old) && isChangeValue(change.new));
}

export async function listBmsChangeHistory(scope: BmsChangeScope): Promise<BmsChangeAction[]> {
    const response = scope.kind === 'asset'
        ? await bmsRpc<unknown>('bms.assets.changes.list',
            scope.stringIndex === undefined ? {} : { stringIndex: scope.stringIndex })
        : await bmsRpc<unknown>('bms.monitoring.alarmPolicy.changes.list',
            { stringKey: scope.stringKey });
    if (!isRecord(response) || !Array.isArray(response.entries) || !response.entries.every(isChangeAction)) {
        throw new Error('OpenEMS returned an invalid change history response.');
    }
    return response.entries;
}

const fieldLabels: Record<string, string> = {
    'site.site_label': 'Site name',
    'site.owner': 'Site owner',
    'site.operational_team': 'Operational team',
    'site.substation': 'Substation',
    'site.coordinates': 'Geographic coordinates',
    'site.maxicom_serial': 'MAXiCom serial number',
    'asset.serial_number': 'Asset serial number',
    'asset.model': 'Asset model',
    'asset.dc_level': 'DC level',
    'asset.battery_bank_id': 'Battery bank / string ID',
    'asset.manufacture_date': 'Manufacturing date',
    'asset.normal_voltage': 'Rated voltage',
    'asset.batch_lot_number': 'Batch / lot number',
    'asset.test_ocv': 'Test open-circuit voltage',
    'asset.test_ir': 'Test internal resistance',
    'asset.replacement_soh_threshold': 'SoH replacement limit',
    'asset.soh_warning_threshold': 'SoH warning limit',
    'alarm.mode': 'Policy mode',
    'alarm.battery_voltage_low_v': 'Battery voltage low (V)',
    'alarm.battery_voltage_high_v': 'Battery voltage high (V)',
    'alarm.low_soc_pct': 'Low SoC (%)',
    'alarm.midpoint_imbalance_v': 'Midpoint imbalance (V)',
    'alarm.cell_temperature_above_average_c': 'Cell temperature above average (°C)',
    'alarm.cell_temperature_above_ambient_c': 'Cell temperature above ambient (°C)',
    'alarm.high_ambient_temperature_c': 'High ambient temperature (°C)'
};

export function changeFieldLabel(key: string): string {
    if (Object.hasOwn(fieldLabels, key)) return fieldLabels[key];
    const field = key.slice(key.indexOf('.') + 1).replaceAll('_', ' ');
    return field.charAt(0).toUpperCase() + field.slice(1);
}
