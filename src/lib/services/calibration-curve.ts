import type { CalibrationReferenceCurve } from './bms-api';

/** Compare the actual business result and active selection, including a re-selection of the same result. */
export function sameCalibrationCurve(left: CalibrationReferenceCurve | null | undefined, right: CalibrationReferenceCurve | null | undefined): boolean {
    if (!left || !right) return !left && !right;
    return left.calibrationEventId === right.calibrationEventId
        && left.calibrationProcessId === right.calibrationProcessId
        && left.processAttemptNumber === right.processAttemptNumber
        && left.publishedAt === right.publishedAt
        && left.selectedAt === right.selectedAt;
}
