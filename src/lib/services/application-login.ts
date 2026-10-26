import type { DeviceConfig } from '$lib/device-config';
import { signInApp, signOutApp } from '$lib/services/app-auth';
import { authenticateBms } from '$lib/services/bms-api';

// Do not mount protected pages until both sessions are ready. Password stays only
// in this submitted call; never persist it or silently replay it on expiry.
export async function signInApplication(username: string, password: string, config: DeviceConfig | null) {
    const user = await signInApp(username, password, config);
    try {
        if (config?.device.product !== 'rts') await authenticateBms(user.username, password);
        return user;
    } catch (cause) {
        signOutApp();
        throw cause;
    }
}
