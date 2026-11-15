import type { BmsAlarmOccurrence, BmsMonitoringFrame } from './bms-api';

type AlarmCondition = Pick<BmsAlarmOccurrence, 'alarm' | 'conditionActive'>;

/** Count the same top-level active occurrences shown by the Alarm Monitor. */
export function countActiveAlarms(alarms: readonly AlarmCondition[] | null | undefined): number | null {
    if (alarms == null) return null;
    let count = 0;
    let sensorFailure = false;
    for (const alarm of alarms) {
        if (!alarm.conditionActive) continue;
        if (alarm.alarm === 'SENSOR_MODULE_FAILURE') sensorFailure = true;
        else count += 1;
    }
    return count + (sensorFailure ? 1 : 0);
}

/** An incomplete fleet total is unavailable, rather than a misleading zero. */
export function countFleetActiveAlarms(stringKeys: readonly string[], alarmsByString: Readonly<Record<string, readonly AlarmCondition[] | null | undefined>>): number | null {
    let total = 0;
    for (const key of stringKeys) {
        const count = countActiveAlarms(alarmsByString[key]);
        if (count === null) return null;
        total += count;
    }
    return total;
}

/** A requested string must never silently fall back to a different string. */
export function initialAlarmStringKey(strings: readonly { id: string }[], requestedKey: string): string {
    if (requestedKey) return strings.some((item) => item.id === requestedKey) ? requestedKey : '';
    return strings[0]?.id ?? '';
}

export function alarmOccurrenceEvaluation(
    frame: Pick<BmsMonitoringFrame, 'stale' | 'alarmEvaluations' | 'cellResistanceEvaluations'> | null,
    occurrence: Pick<BmsAlarmOccurrence, 'alarm' | 'cellIndex'>
) {
    if (!frame || frame.stale) return 'UNAVAILABLE';
    if (occurrence.alarm === 'CELL_RESISTANCE' && occurrence.cellIndex != null && frame.cellResistanceEvaluations) {
        return frame.cellResistanceEvaluations[occurrence.cellIndex] ?? 'UNAVAILABLE';
    }
    return frame.alarmEvaluations[occurrence.alarm];
}
