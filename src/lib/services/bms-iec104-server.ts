import { bmsRpc } from './bms-api';

export type BmsIec104ServerConfig = {
	enabled: boolean;
	bindAddress?: string;
	tcpPort: number;
};

type BmsIec104Point = {
	commonAddress: number;
	stringKey: string;
	ioa: number;
	typeId: number;
	label: string;
	unit: string;
	cellIndex?: number;
};

export type BmsIec104ServerState = BmsIec104ServerConfig & {
	bindAddress: string;
	status: 'DISABLED' | 'STARTING' | 'ACTIVE' | 'ERROR';
	error?: string;
	clientCount: number;
	pointMap: BmsIec104Point[];
};

export function getBmsIec104Server() {
	return bmsRpc<BmsIec104ServerState>('bms.tools.iec104Server.get');
}

export function updateBmsIec104Server(config: BmsIec104ServerConfig) {
	return bmsRpc<BmsIec104ServerState>('bms.tools.iec104Server.update', config);
}
