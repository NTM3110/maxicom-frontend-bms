import {
	Activity,
	BatteryCharging,
	Cable,
	ChartNoAxesCombined,
	CircleGauge,
	CircuitBoard,
	Clock3,
	Database,
	Gauge,
	HardDrive,
	MailWarning,
	Network,
	ShieldCheck,
	SlidersHorizontal,
	Server,
	TableProperties,
	UserRound,
	Wrench
} from '@lucide/svelte';
import type { Component } from 'svelte';

export type NavigationItem = {
	id: string;
	label: string;
	icon: Component;
};

export const accountItem: NavigationItem = { id: 'account', label: 'Account', icon: UserRound };

export const navigationGroups: { label?: string; items: NavigationItem[] }[] = [
	{
		label: 'MONITORING & OPERATIONS',
		items: [
			{ id: 'health-monitor_bms', label: 'Battery Monitoring', icon: CircleGauge },
			{ id: 'measurement-history', label: 'Measurement History', icon: TableProperties },
			{ id: 'health-monitor_hybrid', label: 'Health Monitor', icon: Activity },
			{ id: 'hybrid-controller', label: 'Hybrid Controller', icon: SlidersHorizontal },
			{ id: 'calibration', label: 'Calibration Event', icon: ChartNoAxesCombined },
			{ id: 'assets', label: 'Asset Management', icon: HardDrive }
		]
	},
	{
		label: 'DEVICE CONFIGURATION',
		items: [
			{ id: 'battery-strings', label: 'Battery String Setup', icon: BatteryCharging },
			{ id: 'inverters', label: 'Inverters', icon: Gauge },
			{ id: 'meters', label: 'Meters', icon: Activity },
			{ id: 'data-loggers', label: 'Data Loggers', icon: Database },
			{ id: 'ess', label: 'ESS / Storage', icon: BatteryCharging },
			{ id: 'wika', label: 'Wika', icon: Gauge }
		]
	},
	{
		label: 'CONNECTIVITY',
		items: [
			{ id: 'serial-tcp', label: 'Serial & TCP', icon: Cable },
			{ id: 'modbus-server', label: 'Modbus Server', icon: Server },
			{ id: 'iec104-server', label: 'IEC 104 Server', icon: Server },
			{ id: 'io-module', label: 'I/O Module', icon: CircuitBoard },
			{ id: 'network', label: 'Network', icon: Network },
			{ id: 'vpn', label: 'VPN', icon: ShieldCheck }
		]
	},
	{
		label: 'SYSTEM',
		items: [
			{ id: 'ntp-server', label: 'NTP Server', icon: Clock3 },
			{ id: 'alerts', label: 'Alarm', icon: MailWarning },
			{ id: 'maintenance', label: 'Maintenance', icon: Wrench },
			accountItem
		]
	}
];
