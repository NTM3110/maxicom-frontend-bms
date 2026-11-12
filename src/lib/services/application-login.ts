import type { DeviceConfig } from '$lib/device-config';
import { saveBmsAppUser, signInApp, signOutApp } from '$lib/services/app-auth';
import { authenticateBms, clearBmsSession } from '$lib/services/bms-api';

export async function signInApplication(username: string, password: string, config: DeviceConfig | null) {
    if (config?.device.product === 'rts') return signInApp(username, password, config);
    try {
        return saveBmsAppUser(await authenticateBms(username.trim(), password));
    } catch (cause) {
        clearBmsSession();
        signOutApp();
        throw cause;
    }
}
