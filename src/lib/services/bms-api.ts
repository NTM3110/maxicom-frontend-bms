import { decodeModuleIndices } from '$lib/services/bms-alarm-modules';
import { stringVoltageTolerance } from '$lib/services/voltage-range';
import { browser } from '$app/environment';
import { signOutApp } from '$lib/services/app-auth';
import type { BmsDeviceProfile, BmsSiteProfile } from '$lib/services/bms-asset-profile';
import type { BmsNetworkUpdateParams } from '$lib/contracts/connectivity';
import { bmsRestPath, bmsWebSocketUrl } from '$lib/services/backend-settings';

type RpcResponse = { id:string; result?:Record<string,unknown>; error?:{message?:string;code?:number;data?:unknown} };
export class BmsBackendError extends Error { constructor(message:string,public readonly code?:number,public readonly data?:unknown){super(message);this.name='BmsBackendError';} }
export class BmsTransportError extends Error { constructor(message:string){super(message);this.name='BmsTransportError';} }
const TOKEN_KEY='maxiems-platform-token';
let recoverySessionToken:string|null=null;
let connection:Promise<WebSocket>|null=null;
let activeSocket:WebSocket|null=null;
let connectionGeneration=0;
let platformReadyReconnect:Promise<{ready?:unknown}>|null=null;
const pending=new Map<string,{resolve:(value:Record<string,unknown>)=>void;reject:(reason:Error)=>void;timeout:ReturnType<typeof setTimeout>}>();

function requestId(){if(typeof globalThis.crypto?.randomUUID==='function')return globalThis.crypto.randomUUID();const bytes=new Uint8Array(16);globalThis.crypto?.getRandomValues?.(bytes);bytes[6]=(bytes[6]&15)|64;bytes[8]=(bytes[8]&63)|128;const hex=Array.from(bytes,v=>v.toString(16).padStart(2,'0')).join('');return `${hex.slice(0,8)}-${hex.slice(8,12)}-${hex.slice(12,16)}-${hex.slice(16,20)}-${hex.slice(20)}`;}
function endpoint(){return bmsWebSocketUrl();}
function rejectPending(reason:BmsTransportError){for(const call of pending.values()){clearTimeout(call.timeout);call.reject(reason)}pending.clear();}
export function resetBmsConnection(){connectionGeneration+=1;connection=null;const ws=activeSocket;activeSocket=null;rejectPending(new BmsTransportError('OpenEMS connection was restarted.'));if(ws&&(ws.readyState===WebSocket.CONNECTING||ws.readyState===WebSocket.OPEN))ws.close();}
function socket():Promise<WebSocket>{if(!browser)return Promise.reject(new BmsTransportError('OpenEMS WebSocket is only available in the browser.'));if(connection)return connection;const generation=++connectionGeneration;connection=new Promise<WebSocket>((resolve,reject)=>{const ws=new WebSocket(endpoint());activeSocket=ws;let opened=false;ws.onopen=()=>{if(generation!==connectionGeneration){ws.close();return}opened=true;resolve(ws)};ws.onerror=()=>{if(generation===connectionGeneration&&!opened)reject(new BmsTransportError(`Unable to connect to OpenEMS at ${endpoint()}.`))};ws.onclose=()=>{if(generation!==connectionGeneration)return;connection=null;activeSocket=null;if(!opened)reject(new BmsTransportError('OpenEMS WebSocket closed before connecting.'));rejectPending(new BmsTransportError('OpenEMS WebSocket closed.'))};ws.onmessage=(event)=>{if(generation!==connectionGeneration)return;let response:RpcResponse;try{response=JSON.parse(event.data) as RpcResponse}catch{return}const call=pending.get(response.id);if(!call)return;pending.delete(response.id);clearTimeout(call.timeout);if(response.error)call.reject(new BmsBackendError(response.error.message||'OpenEMS API request failed.',response.error.code,response.error.data));else call.resolve(response.result||{})};}).catch(error=>{if(generation===connectionGeneration){connection=null;activeSocket=null}throw error});return connection;}
async function rawOpenemsRpc<T=Record<string,unknown>>(method:string,params:Record<string,unknown>={},timeoutMs=10000):Promise<T>{let timer:ReturnType<typeof setTimeout>|undefined;const timeoutPromise=new Promise<never>((_,reject)=>{timer=setTimeout(()=>reject(new BmsTransportError(`OpenEMS did not respond to ${method} in time.`)),timeoutMs)});let ws:WebSocket;try{ws=await Promise.race([socket(),timeoutPromise]);}finally{if(timer)clearTimeout(timer)}const id=requestId();return new Promise<T>((resolve,reject)=>{const timeout=setTimeout(()=>{if(pending.delete(id))reject(new BmsTransportError(`OpenEMS did not respond to ${method} in time.`))},timeoutMs);pending.set(id,{resolve:value=>resolve(value as T),reject,timeout});try{ws.send(JSON.stringify({jsonrpc:'2.0',id,method,params}))}catch(error){clearTimeout(timeout);pending.delete(id);const detail=error instanceof Error&&error.message?` ${error.message}`:'';reject(new BmsTransportError(`Unable to send OpenEMS request.${detail}`))}});}

export const BMS_SESSION_EXPIRED_MESSAGE='Your session has expired or was revoked. Please sign in again.';
const sessionExpiredListeners=new Set<()=>void>();
let sessionInvalidated=false;
export function onBmsSessionExpired(listener:()=>void){sessionExpiredListeners.add(listener);return()=>{sessionExpiredListeners.delete(listener)};}
export function expireBmsSession(rejectedToken:string|null){
    if(!browser||sessionInvalidated||bmsSessionToken()!==rejectedToken)return;
    sessionInvalidated=true;
    clearBmsSession();
    signOutApp();
    for(const listener of sessionExpiredListeners)listener();
}
export async function openemsRpc<T=Record<string,unknown>>(method:string,params:Record<string,unknown>={},timeoutMs=10000):Promise<T>{
    try{return await rawOpenemsRpc<T>(method,params,timeoutMs)}catch(cause){
        // Match the endpoint's authoritative authentication error, never a generic
        // permission/validation error or a failed transport. Compare the submitted
        // token so a delayed rejection cannot revoke a new login.
        if(typeof params.token==='string'&&cause instanceof BmsBackendError&&
            ['Session is invalid or expired','BMS session is invalid or expired','BMS session token is required'].includes(cause.message)){
            expireBmsSession(params.token);
        }
        throw cause;
    }
}

export function bmsSessionToken(){return browser?sessionStorage.getItem(TOKEN_KEY):null;}
export function hasBmsSession(){return !!bmsSessionToken();}
export function clearBmsSession(){recoverySessionToken=null;if(browser)sessionStorage.removeItem(TOKEN_KEY);}
function reconnectPlatformReady(){
	if(platformReadyReconnect)return platformReadyReconnect;
	resetBmsConnection();
	platformReadyReconnect=openemsRpc<{ready?:unknown}>('platformReady',{},5000)
		.finally(()=>{platformReadyReconnect=null;});
	return platformReadyReconnect;
}
export async function platformReady(){
	try{
		const response=await openemsRpc<{ready?:unknown}>('platformReady',{},5000);
		return response.ready===true;
	}catch(cause){
		// A browser can keep an OPEN WebSocket whose peer no longer answers after
		// Edge is rebuilt/restarted. Do not keep reusing that cached transport for
		// readiness probes: reconnect once, then surface the authoritative failure.
		if(!(cause instanceof BmsTransportError))throw cause;
		const response=await reconnectPlatformReady();
		return response.ready===true;
	}
}
export type BmsPrincipal = { username: string; roles: string[]; passwordChangeRequired?: boolean };
function principalFromResponse(response: Partial<BmsPrincipal>): BmsPrincipal {
    if (typeof response.username !== 'string' || !response.username || !Array.isArray(response.roles)
        || response.roles.some(role => typeof role !== 'string')) throw new Error('The platform returned an invalid account.');
    return {
        username: response.username,
        roles: response.roles,
        ...(response.passwordChangeRequired === true ? { passwordChangeRequired: true } : {})
    };
}
export async function authenticateBms(username: string, password: string): Promise<BmsPrincipal> {
    const response = await openemsRpc<Partial<BmsPrincipal> & { token?: unknown }>('platformAuthenticate', { username, password });
    if (typeof response.token !== 'string' || !response.token) throw new Error('The platform returned an invalid session token.');
    const principal = principalFromResponse(response);
    sessionStorage.setItem(TOKEN_KEY, response.token);
    recoverySessionToken = principal.passwordChangeRequired ? response.token : null;
    sessionInvalidated = false;
    return principal;
}
export async function getBmsPrincipal(): Promise<BmsPrincipal> {
    const current = bmsSessionToken();
    const principal = principalFromResponse(await bmsRpc<Partial<BmsPrincipal>>('platformAuthenticateWithToken', {}));
    if (bmsSessionToken() === current) recoverySessionToken = principal.passwordChangeRequired ? current : null;
    return principal;
}
export type BmsManagedAccount = { id: string; username: string; name: string; enabled: boolean; roles: string[] };
export async function listBmsAccounts() {
    return (await bmsRpc<{ accounts: BmsManagedAccount[] }>('platformAccounts.list', {})).accounts;
}
export function createBmsAccount(input: { username: string; name: string; password: string; roles: string[] }) {
    return bmsRpc<BmsManagedAccount>('platformAccounts.create', input);
}
export function updateBmsAccount(input: Pick<BmsManagedAccount, 'id' | 'enabled' | 'roles'>) {
    return bmsRpc<BmsManagedAccount>('platformAccounts.update', input);
}
export async function deleteBmsAccount(id: BmsManagedAccount['id']): Promise<void> {
    await bmsRpc('platformAccounts.delete', { id });
}
export async function logoutBms(){const current=bmsSessionToken();try{if(current)await openemsRpc('platformLogout',{token:current});}finally{if(browser&&bmsSessionToken()===current)clearBmsSession();}}
export type BmsKeyboardAction='normal'|'dialer'|'hide';
export async function notifyBmsKeyboard(action:BmsKeyboardAction,timeoutMs=1000){const current=bmsSessionToken();if(!current||current===recoverySessionToken){if(action!=='normal')return;await openemsRpc('bms.tools.keyboard',{action},timeoutMs);return;}await openemsRpc('bms.tools.keyboard',{token:current,action},timeoutMs);}
function token(){const value=bmsSessionToken();if(!value){expireBmsSession(null);throw new Error(BMS_SESSION_EXPIRED_MESSAGE);}return value;}
/** Fixed recovery request on a fresh, one-shot socket; never cancels shared RPCs. */
export async function forceOpenBmsKeyboard(timeoutMs = 3500) {
    if (!browser) throw new BmsTransportError('The device keyboard is only available in the browser.');
    const current = bmsSessionToken();
    const params = current && current !== recoverySessionToken ? { token: current } : {};
    try {
        await new Promise<void>((resolve, reject) => {
            const ws = new WebSocket(endpoint());
            const id = requestId();
            let settled = false;
            const finish = (cause?: Error) => {
                if (settled) return;
                settled = true;
                clearTimeout(timer);
                ws.onopen = null; ws.onclose = null; ws.onerror = null; ws.onmessage = null;
                if (ws.readyState === WebSocket.CONNECTING || ws.readyState === WebSocket.OPEN) ws.close();
                if (cause) reject(cause); else resolve();
            };
            const timer = setTimeout(() => finish(new BmsTransportError('The device keyboard did not respond in time.')), timeoutMs);
            ws.onopen = () => {
                try { ws.send(JSON.stringify({ jsonrpc: '2.0', id, method: 'bms.tools.keyboard.open', params })); }
                catch { finish(new BmsTransportError('Unable to send the device keyboard request.')); }
            };
            ws.onerror = () => finish(new BmsTransportError('Unable to connect to the device keyboard.'));
            ws.onclose = () => finish(new BmsTransportError('The device keyboard connection closed before responding.'));
            ws.onmessage = event => {
                let response: RpcResponse;
                try { response = JSON.parse(event.data) as RpcResponse; } catch { return; }
                if (response.id !== id) return;
                if (response.error) finish(new BmsBackendError(response.error.message || 'Unable to open the device keyboard.', response.error.code, response.error.data));
                else if (response.result?.requested !== true) finish(new BmsBackendError('The device keyboard request was not accepted.'));
                else finish();
            };
        });
    } catch (cause) {
        if (typeof params.token === 'string' && cause instanceof BmsBackendError &&
            ['Session is invalid or expired', 'BMS session is invalid or expired', 'BMS session token is required'].includes(cause.message)) {
            expireBmsSession(params.token);
        }
        throw cause;
    }
}

export function bmsRpc<T=Record<string,unknown>>(method:string,params:Record<string,unknown>={}){return openemsRpc<T>(method,{...params,token:token()});}

export type SocCheckpointPolicy='DISABLED'|'PERSIST_DATABASE';
export type NominalCellVoltageV=1.2|2;
export type RatedStringVoltageV=110|220;
export type BatteryString={id:string;configVersionId?:string;stringIndex:number;stringName:string;cellBrand:string;cellModel:string;cellQty:number;ratedCapacity:number;nominalCellVoltageV?:NominalCellVoltageV|null;ratedVoltageV?:RatedStringVoltageV|null;chargeCurrentLimitA?:number|null;cutoffVoltage:number;floatVoltage:number;boostVoltage:number;floatVoltageToleranceV:number;boostVoltageToleranceV:number;rNew:number;serialPortId:string;tcCurrentOffsetA?:number;socCheckpointPolicy:SocCheckpointPolicy};
type StringFormFields=Omit<BatteryString,'id'|'nominalCellVoltageV'|'ratedVoltageV'|'chargeCurrentLimitA'>&{
    nominalCellVoltageV:NominalCellVoltageV; ratedVoltageV:RatedStringVoltageV;
};
export type StringCreateFormData=Omit<StringFormFields,'stringName'>;
export type StringUpdateFormData=Omit<StringFormFields,'stringIndex'>;
export type StringReadinessTrace={operationId:string;operation:string;expectedCellCount:number;startedAt:number;configAdminCompletedAt:number|null;componentsAvailableAt:number|null;firstTaReadAt:number|null;firstTcReadAt:number|null;completeReadAt:number|null;calculatorSnapshotAt:number|null;complete:boolean;successfulTaIds:number[];pendingTaIds:number[];failedTaIds:number[];tcState:'PENDING'|'SUCCESS'|'FAILED';calculatorFailureCount:number;observedFailureCount:number;restartCount:number};
export type BmsEstimatorProvenance={method:string|null;state:string|null;quality:'VALID'|'ESTIMATED'|'PROVISIONAL'|'AUTHORITATIVE'|'RETAINED'|'UNAVAILABLE'|string;note:string|null};
export type BmsCellMeasurementQuality='FRESH'|'RETAINED'|'STALE'|'UNAVAILABLE';
export type BmsCellTelemetry={id:number;voltage:number|null;temperature:number|null;resistance:number|null;ir:number|null;soc:number|null;soh:number|null;availabilityWarning:string|null;measuredAtEpochMs:number|null;ageMs:number|null;quality:BmsCellMeasurementQuality;socEstimator:BmsEstimatorProvenance|null;sohEstimator:BmsEstimatorProvenance|null};
export type BmsStringTelemetry={stringIndex:number;stringName:string;cellQty:number;active:boolean;statusMessage:string|null;summary:{stringVoltage:number|null;midpointVoltage:number|null;midpointLeftVoltage:number|null;midpointRightVoltage:number|null;stringCurrent:number|null;tcCurrentA:number|null;
    batteryPowerW:number|null;
    remainingDischargeHours:number|null;
    averageCellSohPct:number|null;
    minimumCellSohPct:number|null;
    ambientTemperature:number|null;avgVoltage:number|null;avgTemperature:number|null;avgResistance:number|null;maxVoltageCellIndex:number|null;minVoltageCellIndex:number|null;maxResistanceCellIndex:number|null;minResistanceCellIndex:number|null;maxTemperatureCellIndex:number|null;minTemperatureCellIndex:number|null;maxVoltage:number|null;minVoltage:number|null;maxResistance:number|null;minResistance:number|null;maxTemperature:number|null;minTemperature:number|null;stringSoC:number|null;stringSoH:number|null;socEstimator:BmsEstimatorProvenance|null;sohEstimator:BmsEstimatorProvenance|null};calculation:{calculatorAvailable:boolean;calculatedSocCellCount:number;calculatedSohCellCount:number;error:string|null;consecutiveSnapshotFailures:number;snapshotStale:boolean;snapshotAgeMs:number|null;snapshotSequence:number|null;unavailableTaCellIds:number[];stringWarning:string|null;snapshotTimestamp:number|null};cells:BmsCellTelemetry[];monitoring:BmsMonitoringFrame|null};
export type BmsDashboardItem={config:BatteryString;telemetry:BmsStringTelemetry;readiness:StringReadinessTrace|null};
type OpenemsString=Partial<Record<keyof Omit<BatteryString,'id'>,unknown>>;
function num(value:unknown,fallback=0){const parsed=Number(value);return Number.isFinite(parsed)?parsed:fallback;}
function str(value:unknown,fallback=''){return typeof value==='string'?value:fallback;}
function mapString(value:OpenemsString):BatteryString|null{
    const stringIndex=num(value.stringIndex);
    if(!Number.isInteger(stringIndex)||stringIndex<1)return null;
    const cellVoltage=nullableNumber(value.nominalCellVoltageV);
    const stringVoltage=nullableNumber(value.ratedVoltageV);
    return {
        id:`str${stringIndex}`,configVersionId:typeof value.configVersionId==='string'?value.configVersionId:undefined,
        stringIndex,stringName:str(value.stringName,`String ${stringIndex}`),cellBrand:str(value.cellBrand),cellModel:str(value.cellModel),
        cellQty:num(value.cellQty),ratedCapacity:num(value.ratedCapacity),
        nominalCellVoltageV:cellVoltage===1.2||cellVoltage===2?cellVoltage:null,
        ratedVoltageV:stringVoltage===110||stringVoltage===220?stringVoltage:null,
        chargeCurrentLimitA:nullableNumber(value.chargeCurrentLimitA),
        cutoffVoltage:num(value.cutoffVoltage),floatVoltage:num(value.floatVoltage),boostVoltage:num(value.boostVoltage),
        floatVoltageToleranceV:stringVoltageTolerance(value.floatVoltageToleranceV),boostVoltageToleranceV:stringVoltageTolerance(value.boostVoltageToleranceV),
        rNew:num(value.rNew),serialPortId:str(value.serialPortId),
        tcCurrentOffsetA:nullableNumber(value.tcCurrentOffsetA)??undefined,
        socCheckpointPolicy:str(value.socCheckpointPolicy,'DISABLED')==='PERSIST_DATABASE'?'PERSIST_DATABASE':'DISABLED'
    };
}
function stringParams(form:StringCreateFormData|StringUpdateFormData,stringIndex?:number){return{...(stringIndex===undefined?{}:{stringIndex}),...form,startTaUnitId:1};}
export async function listBmsStrings(){const response=await bmsRpc<{strings?:OpenemsString[]}>('bms.strings.list');return(response.strings??[]).map(mapString).filter((v):v is BatteryString=>v!==null).sort((a,b)=>a.stringIndex-b.stringIndex);}
export async function getBmsStringData(stringIndex:number){const value=await bmsRpc<OpenemsString>('bms.strings.getData',{stringIndex});return mapString(value);}
function nullableNumber(value:unknown){if(value===null||value===undefined||value==='')return null;const parsed=Number(value);return Number.isFinite(parsed)?parsed:null;}
function object(value:unknown):Record<string,unknown>{return value!==null&&typeof value==='object'&&!Array.isArray(value)?value as Record<string,unknown>:{};}
function nullableString(value:unknown){return typeof value==='string'&&value.trim()?value:null;}
function nullableBoolean(value:unknown){return typeof value==='boolean'?value:null;}
function stringArray(value:unknown){return Array.isArray(value)?value.filter((item):item is string=>typeof item==='string'):[];}
function estimatorProvenance(value:unknown):BmsEstimatorProvenance|null{if(value===null||value===undefined)return null;const v=object(value);return{method:nullableString(v.method),state:nullableString(v.state),quality:str(v.quality,'UNAVAILABLE'),note:nullableString(v.note)};}
export async function getBmsStringTelemetry(stringIndex:number):Promise<BmsStringTelemetry>{const value=await bmsRpc<OpenemsString&{active?:unknown;statusMessage?:unknown;stringData?:Record<string,unknown>;cellsData?:Array<Record<string,unknown>>;calculationStatus?:Record<string,unknown>;monitoring?:unknown}>('bms.strings.getData',{stringIndex});const data=value.stringData??{},calculation=value.calculationStatus??{},snapshotStale=calculation.snapshotStale===true;const measurement=(field:string)=>snapshotStale?null:nullableNumber(data[field]);return{stringIndex,stringName:str(value.stringName,`String ${stringIndex}`),cellQty:num(value.cellQty),active:value.active===true,statusMessage:typeof value.statusMessage==='string'?value.statusMessage:null,summary:{stringVoltage:measurement('stringVoltage'),midpointVoltage:measurement('midpointVoltage'),midpointLeftVoltage:measurement('midpointLeftVoltage'),midpointRightVoltage:measurement('midpointRightVoltage'),stringCurrent:measurement('stringCurrent'),tcCurrentA:typeof data.tcCurrentA==='number'?measurement('tcCurrentA'):null,
        batteryPowerW:typeof data.batteryPowerW==='number'?measurement('batteryPowerW'):null,
        remainingDischargeHours:typeof data.remainingDischargeHours==='number'?measurement('remainingDischargeHours'):null,
        averageCellSohPct:typeof data.averageCellSohPct==='number'?measurement('averageCellSohPct'):null,
        minimumCellSohPct:typeof data.minimumCellSohPct==='number'?measurement('minimumCellSohPct'):null,
        ambientTemperature:measurement('ambientTemperature'),avgVoltage:measurement('avgVoltage'),avgTemperature:measurement('avgTemperature'),avgResistance:measurement('avgResistance'),maxVoltageCellIndex:measurement('maxVoltageCellIndex'),minVoltageCellIndex:measurement('minVoltageCellIndex'),maxResistanceCellIndex:measurement('maxResistanceCellIndex'),minResistanceCellIndex:measurement('minResistanceCellIndex'),maxTemperatureCellIndex:measurement('maxTemperatureCellIndex'),minTemperatureCellIndex:measurement('minTemperatureCellIndex'),maxVoltage:measurement('maxVoltage'),minVoltage:measurement('minVoltage'),maxResistance:measurement('maxResistance'),minResistance:measurement('minResistance'),maxTemperature:measurement('maxTemperature'),minTemperature:measurement('minTemperature'),stringSoC:measurement('stringSoC'),stringSoH:measurement('stringSoH'),socEstimator:snapshotStale?null:estimatorProvenance(data.socEstimator),sohEstimator:snapshotStale?null:estimatorProvenance(data.sohEstimator)},calculation:{calculatorAvailable:calculation.calculatorAvailable===true,calculatedSocCellCount:num(calculation.calculatedSocCellCount),calculatedSohCellCount:num(calculation.calculatedSohCellCount),error:typeof calculation.error==='string'?calculation.error:null,consecutiveSnapshotFailures:num(calculation.consecutiveSnapshotFailures),snapshotStale,snapshotAgeMs:nullableNumber(calculation.snapshotAgeMs),snapshotSequence:nullableNumber(calculation.snapshotSequence),unavailableTaCellIds:Array.isArray(calculation.unavailableTaCellIds)?calculation.unavailableTaCellIds.map(nullableNumber).filter((v):v is number=>v!==null):[],stringWarning:typeof calculation.stringWarning==='string'?calculation.stringWarning:null,snapshotTimestamp:nullableNumber(calculation.snapshotTimestamp)},cells:(value.cellsData??[]).map((cell,index)=>{const quality=cellQuality(cell.quality,snapshotStale),expose=quality==='FRESH'||quality==='RETAINED';return{id:nullableNumber(cell.cellId)??index+1,voltage:expose?nullableNumber(cell.voltage):null,temperature:expose?nullableNumber(cell.temperature):null,resistance:expose?nullableNumber(cell.internalResistance):null,ir:expose?nullableNumber(cell.ir):null,soc:expose?nullableNumber(cell.soc):null,soh:expose?nullableNumber(cell.soh):null,availabilityWarning:typeof cell.availabilityWarning==='string'?cell.availabilityWarning:null,measuredAtEpochMs:nullableNumber(cell.measuredAtEpochMs),ageMs:nullableNumber(cell.ageMs),quality,socEstimator:expose?estimatorProvenance(cell.socEstimator):null,sohEstimator:expose?estimatorProvenance(cell.sohEstimator):null};}),monitoring:monitoringFrame(value.monitoring)};}
/** Dashboard and detail share the exact same authoritative string APIs used by the original BMS UI. */
export async function downloadCurrentBmsMeasurement(stringIndex: number, format: 'XLSX' | 'PDF') {
    const file = await bmsRpc<{ filename: string; mediaType: string; contentBase64: string }>(
        'bms.strings.exportCurrent', { stringIndex, format });
    const bytes = Uint8Array.from(atob(file.contentBase64), character => character.charCodeAt(0));
    const url = URL.createObjectURL(new Blob([bytes], { type: file.mediaType }));
    const link = document.createElement('a');
    link.href = url;
    link.download = file.filename;
    try {
        document.body.appendChild(link);
        link.click();
    } finally {
        link.remove();
        setTimeout(() => URL.revokeObjectURL(url), 1000);
    }
}
export async function getBmsDashboardSnapshot():Promise<BmsDashboardItem[]>{const strings=await listBmsStrings();return Promise.all(strings.map(async config=>{const[telemetry,readiness]=await Promise.all([getBmsStringTelemetry(config.stringIndex),getBmsStringReadiness(config.stringIndex).catch(()=>null)]);return{config,telemetry,readiness}}));}
export async function getBmsStringReadiness(stringIndex:number){const response=await bmsRpc<{trace?:StringReadinessTrace|null}>('bms.strings.readiness',{stringIndex});return response.trace??null;}
export async function createBmsString(form:StringCreateFormData){const value=await bmsRpc<OpenemsString>('bms.strings.create',stringParams(form));const mapped=mapString(value);if(!mapped)throw new Error('OpenEMS created the string but returned invalid data.');return mapped;}
export async function updateBmsString(stringIndex:number,form:StringUpdateFormData,expectedConfigVersionId?:string){const value=await bmsRpc<OpenemsString>('bms.strings.update',{...stringParams(form,stringIndex),expectedConfigVersionId});const mapped=mapString(value);if(!mapped)throw new Error('OpenEMS updated the string but returned invalid data.');return mapped;}
export function deleteBmsString(stringIndex:number){return bmsRpc('bms.strings.delete',{stringIndex});}

export type BmsMonitoringMode={mode:string;source:string;quality:string;resolvedAt:string|null;snapshotGeneration:string|null;snapshotSequence:number|null;reason:string|null};
export type BmsMonitoringMeasurements={batteryVoltageV:number|null;midpointVoltageV:number|null;batteryCurrentA:number|null;batteryPowerW:number|null;floatCurrentA:number|null;minCellVoltageV:number|null;maxCellVoltageV:number|null;averageCellVoltageV:number|null;maxCellResistanceUohm:number|null;averageCellResistanceUohm:number|null;ambientTemperatureC:number|null;maxCellTemperatureC:number|null;averageCellTemperatureC:number|null;batterySocPct:number|null;remainingDischargeHours:number|null;batterySohPct:number|null;minimumCellSohPct:number|null};
export type BmsMonitoringCell={cellIndex:number;voltageV:number|null;resistanceUohm:number|null;temperatureC:number|null;socPct:number|null;sohPct:number|null;availabilityWarning:string|null;measuredAtEpochMs:number|null;ageMs:number|null;quality:BmsCellMeasurementQuality;socEstimator:BmsEstimatorProvenance|null;sohEstimator:BmsEstimatorProvenance|null};
export type BmsMonitoringThresholds={lowCellDeviationFraction:number|null;highCellDeviationFraction:number|null;batteryVoltageLowV:number|null;batteryVoltageHighV:number|null;resistanceBaselineMultiplier:number|null;cellTemperatureAboveAverageC:number|null;cellTemperatureAboveAmbientC:number|null;floatCurrentBaselineMultiplier:number|null;floatChargeOvercurrentA:number|null;chargeOvercurrentA:number|null;lowSocPct:number|null;highAmbientTemperatureC:number|null;midpointImbalanceV:number|null};
export type BmsActiveCalibration={active:boolean;calibrationEventId:number|null;calibrationStageId:number|null;calibrationProcessId:number|null;processAttemptNumber:number|null;eventType:string|null;stageType:string|null;processType:string|null;chargeCurrentLimitA:number|null};
export type BmsMonitoringAlarmDetail={alarm:string;cellIndex:number|null;observedValue:number|null;thresholdValue:number|null;reason:string|null};
export type BmsAlarmEvaluation='AVAILABLE'|'UNAVAILABLE'|'INVALID';
export type BmsMonitoringFrame={stringKey:string;snapshotGeneration:string|null;snapshotSequence:number|null;publicationGeneration:string|null;publicationRevision:number|null;alarmEvaluations:Record<string,BmsAlarmEvaluation>;cellResistanceEvaluations?:Record<string,BmsAlarmEvaluation>;liveResistanceAlarmReferenceUohm?:number|null;capturedAt:string|null;capturedAtEpochMs:number|null;currentMeasuredAtEpochMs:number|null;currentQuality:string;stale:boolean;measurements:BmsMonitoringMeasurements|null;cells:BmsMonitoringCell[];thresholds:BmsMonitoringThresholds|null;activeCalibration:BmsActiveCalibration|null;operatingMode:BmsMonitoringMode|null;currentDirectionMapping:string;alarmMask:number;activeAlarms:string[];alarmDetails:BmsMonitoringAlarmDetail[];qualityWarning:string|null;socEstimator:BmsEstimatorProvenance|null;sohEstimator:BmsEstimatorProvenance|null};
export type BmsAlarmTransition={affectedCellIndices?:number[];id:number;type:string;transitionedAt:string|null;actor:string|null;observedValue:number|null;thresholdValue:number|null;reason:string|null;sourceGeneration:string|null;sourceSequence:number|null;sourceCapturedAt:string|null;policyVersion:number};
export type BmsAlarmOccurrence={affectedCellIndices?:number[];currentAffectedCellIndices?:number[];triggerAffectedCellIndices?:number[];id:number;stringKey:string;alarm:string;subjectKey:string;cellIndex:number|null;status:string;conditionActive:boolean;raisedAt:string|null;conditionClearedAt:string|null;clearedAt:string|null;acknowledgedAt:string|null;acknowledgedBy:string|null;triggerObservedValue:number|null;triggerThresholdValue:number|null;triggerReferenceKind?:string|null;triggerReferenceValue?:number|null;triggerReferenceEventId?:number|null;triggerReferenceSampleId?:number|null;unit?:string|null;triggerReason:string|null;triggerGeneration:string|null;triggerSequence:number|null;triggerCapturedAt:string|null;activeCalibration:BmsActiveCalibration|null;policyVersion:number;triggerPolicyVersion:number|null;raiseSamples:number;clearSamples:number;hysteresisValue:number;hysteresisUnit:string;latching:boolean;transitions:BmsAlarmTransition[]};
export type BmsAlarmProcessorCheckpoint={publicationGeneration:string|null;publicationRevision:number|null;processedAt:string|null};
export type BmsAlarmListResult={alarms:BmsAlarmOccurrence[];processorCheckpoint:BmsAlarmProcessorCheckpoint|null;nextCursor?:string|null};

function monitoringMeasurements(value:unknown):BmsMonitoringMeasurements|null{if(value===null||value===undefined)return null;const v=object(value);return{batteryVoltageV:nullableNumber(v.batteryVoltageV),midpointVoltageV:nullableNumber(v.midpointVoltageV),batteryCurrentA:nullableNumber(v.batteryCurrentA),batteryPowerW:nullableNumber(v.batteryPowerW),floatCurrentA:nullableNumber(v.floatCurrentA),minCellVoltageV:nullableNumber(v.minCellVoltageV),maxCellVoltageV:nullableNumber(v.maxCellVoltageV),averageCellVoltageV:nullableNumber(v.averageCellVoltageV),maxCellResistanceUohm:nullableNumber(v.maxCellResistanceUohm),averageCellResistanceUohm:nullableNumber(v.averageCellResistanceUohm),ambientTemperatureC:nullableNumber(v.ambientTemperatureC),maxCellTemperatureC:nullableNumber(v.maxCellTemperatureC),averageCellTemperatureC:nullableNumber(v.averageCellTemperatureC),batterySocPct:nullableNumber(v.batterySocPct),remainingDischargeHours:nullableNumber(v.remainingDischargeHours),batterySohPct:nullableNumber(v.batterySohPct),minimumCellSohPct:nullableNumber(v.minimumCellSohPct)};}
function cellQuality(value:unknown,snapshotStale=false):BmsCellMeasurementQuality{if(snapshotStale)return'STALE';return value==='FRESH'||value==='RETAINED'||value==='STALE'||value==='UNAVAILABLE'?value:'UNAVAILABLE';}
function monitoringCell(value:unknown):BmsMonitoringCell{const v=object(value),quality=cellQuality(v.quality),expose=quality==='FRESH'||quality==='RETAINED';return{cellIndex:num(v.cellIndex),voltageV:expose?nullableNumber(v.voltageV):null,resistanceUohm:expose?nullableNumber(v.resistanceUohm):null,temperatureC:expose?nullableNumber(v.temperatureC):null,socPct:expose?nullableNumber(v.socPct):null,sohPct:expose?nullableNumber(v.sohPct):null,availabilityWarning:nullableString(v.availabilityWarning),measuredAtEpochMs:nullableNumber(v.measuredAtEpochMs),ageMs:nullableNumber(v.ageMs),quality,socEstimator:expose?estimatorProvenance(v.socEstimator):null,sohEstimator:expose?estimatorProvenance(v.sohEstimator):null};}
function monitoringThresholds(value:unknown):BmsMonitoringThresholds|null{if(value===null||value===undefined)return null;const v=object(value);return{lowCellDeviationFraction:nullableNumber(v.lowCellDeviationFraction),highCellDeviationFraction:nullableNumber(v.highCellDeviationFraction),batteryVoltageLowV:nullableNumber(v.batteryVoltageLowV),batteryVoltageHighV:nullableNumber(v.batteryVoltageHighV),resistanceBaselineMultiplier:nullableNumber(v.resistanceBaselineMultiplier),cellTemperatureAboveAverageC:nullableNumber(v.cellTemperatureAboveAverageC),cellTemperatureAboveAmbientC:nullableNumber(v.cellTemperatureAboveAmbientC),floatCurrentBaselineMultiplier:nullableNumber(v.floatCurrentBaselineMultiplier),floatChargeOvercurrentA:nullableNumber(v.floatChargeOvercurrentA),chargeOvercurrentA:nullableNumber(v.chargeOvercurrentA),lowSocPct:nullableNumber(v.lowSocPct),highAmbientTemperatureC:nullableNumber(v.highAmbientTemperatureC),midpointImbalanceV:nullableNumber(v.midpointImbalanceV)};}
function activeCalibration(value:unknown):BmsActiveCalibration|null{if(value===null||value===undefined)return null;const v=object(value);return{active:v.active===true,calibrationEventId:nullableNumber(v.calibrationEventId),calibrationStageId:nullableNumber(v.calibrationStageId),calibrationProcessId:nullableNumber(v.calibrationProcessId),processAttemptNumber:nullableNumber(v.processAttemptNumber),eventType:nullableString(v.eventType),stageType:nullableString(v.stageType),processType:nullableString(v.processType),chargeCurrentLimitA:nullableNumber(v.chargeCurrentLimitA)};}
function monitoringMode(value:unknown):BmsMonitoringMode|null{if(value===null||value===undefined)return null;const v=object(value);return{mode:str(v.mode,'UNKNOWN'),source:str(v.source,'UNKNOWN'),quality:str(v.quality,'UNKNOWN'),resolvedAt:nullableString(v.resolvedAt),snapshotGeneration:nullableString(v.snapshotGeneration),snapshotSequence:nullableNumber(v.snapshotSequence),reason:nullableString(v.reason)};}
function alarmDetail(value:unknown):BmsMonitoringAlarmDetail{const v=object(value);return{alarm:str(v.alarm,'UNKNOWN'),cellIndex:nullableNumber(v.cellIndex),observedValue:nullableNumber(v.observedValue),thresholdValue:nullableNumber(v.thresholdValue),reason:nullableString(v.reason)};}
function monitoringFrame(value:unknown):BmsMonitoringFrame|null {
    if (value == null) return null;
    const v = object(value);
    const liveResistanceReference = v.liveResistanceAlarmReferenceUohm;
    return {
        stringKey: str(v.stringKey),
        snapshotGeneration: nullableString(v.snapshotGeneration),
        snapshotSequence: nullableNumber(v.snapshotSequence),
        publicationGeneration: nullableString(v.publicationGeneration),
        publicationRevision: nullableNumber(v.publicationRevision),
        alarmEvaluations: monitoringAlarmEvaluations(v.alarmEvaluations),
        cellResistanceEvaluations: v.cellResistanceEvaluations == null ? undefined : monitoringAlarmEvaluations(v.cellResistanceEvaluations),
        liveResistanceAlarmReferenceUohm: typeof liveResistanceReference === 'number' &&
            Number.isFinite(liveResistanceReference) && liveResistanceReference > 0 ? liveResistanceReference : null,
        capturedAt: nullableString(v.capturedAt),
        capturedAtEpochMs: nullableNumber(v.capturedAtEpochMs),
        currentMeasuredAtEpochMs: nullableNumber(v.currentMeasuredAtEpochMs),
        currentQuality: str(v.currentQuality, 'UNKNOWN'),
        stale: v.stale === true,
        measurements: monitoringMeasurements(v.measurements),
        cells: Array.isArray(v.cells) ? v.cells.map(monitoringCell) : [],
        thresholds: monitoringThresholds(v.thresholds),
        activeCalibration: activeCalibration(v.activeCalibration),
        operatingMode: monitoringMode(v.operatingMode),
        currentDirectionMapping: str(v.currentDirectionMapping, 'UNKNOWN'),
        alarmMask: num(v.alarmMask),
        activeAlarms: stringArray(v.activeAlarms),
        alarmDetails: Array.isArray(v.alarmDetails) ? v.alarmDetails.map(alarmDetail) : [],
        qualityWarning: nullableString(v.qualityWarning),
        socEstimator: estimatorProvenance(v.socEstimator),
        sohEstimator: estimatorProvenance(v.sohEstimator)
    };
}
function monitoringAlarmEvaluations(value:unknown):Record<string,BmsAlarmEvaluation>{
    const result:Record<string,BmsAlarmEvaluation>={};
    for(const [alarm,status] of Object.entries(object(value))){
        if(status==='AVAILABLE'||status==='UNAVAILABLE'||status==='INVALID')result[alarm]=status;
    }
    return result;
}
function alarmTransition(value:unknown):BmsAlarmTransition{const v=object(value);return{affectedCellIndices:decodeModuleIndices(v.affectedCellIndices),id:num(v.id),type:str(v.type,'UNKNOWN'),transitionedAt:nullableString(v.transitionedAt),actor:nullableString(v.actor),observedValue:nullableNumber(v.observedValue),thresholdValue:nullableNumber(v.thresholdValue),reason:nullableString(v.reason),sourceGeneration:nullableString(v.sourceGeneration),sourceSequence:nullableNumber(v.sourceSequence),sourceCapturedAt:nullableString(v.sourceCapturedAt),policyVersion:num(v.policyVersion)};}
function alarmOccurrence(value:unknown):BmsAlarmOccurrence{const v=object(value);return{affectedCellIndices:decodeModuleIndices(v.affectedCellIndices),currentAffectedCellIndices:decodeModuleIndices(v.currentAffectedCellIndices),triggerAffectedCellIndices:decodeModuleIndices(v.triggerAffectedCellIndices),id:num(v.id),stringKey:str(v.stringKey),alarm:str(v.alarm,'UNKNOWN'),subjectKey:str(v.subjectKey,'STRING'),cellIndex:nullableNumber(v.cellIndex),status:str(v.status,'UNKNOWN'),conditionActive:v.conditionActive===true,raisedAt:nullableString(v.raisedAt),conditionClearedAt:nullableString(v.conditionClearedAt),clearedAt:nullableString(v.clearedAt),acknowledgedAt:nullableString(v.acknowledgedAt),acknowledgedBy:nullableString(v.acknowledgedBy),triggerObservedValue:nullableNumber(v.triggerObservedValue),triggerThresholdValue:nullableNumber(v.triggerThresholdValue),triggerReferenceKind:nullableString(v.triggerReferenceKind),triggerReferenceValue:nullableNumber(v.triggerReferenceValue),triggerReferenceEventId:nullableNumber(object(v.triggerReference).calibrationEventId),triggerReferenceSampleId:nullableNumber(v.triggerReferenceSampleId),unit:nullableString(v.unit),triggerReason:nullableString(v.triggerReason),triggerGeneration:nullableString(v.triggerGeneration),triggerSequence:nullableNumber(v.triggerSequence),triggerCapturedAt:nullableString(v.triggerCapturedAt),activeCalibration:activeCalibration(v.activeCalibration),policyVersion:num(v.policyVersion),triggerPolicyVersion:nullableNumber(v.triggerPolicyVersion),raiseSamples:num(v.raiseSamples),clearSamples:num(v.clearSamples),hysteresisValue:num(v.hysteresisValue),hysteresisUnit:str(v.hysteresisUnit),latching:v.latching===true,transitions:Array.isArray(v.transitions)?v.transitions.map(alarmTransition):[]};}
export async function getBmsMonitoring(stringKey:string):Promise<BmsMonitoringFrame|null>{
    const response=await bmsRpc<{contractVersion?:unknown;frame?:unknown}>('bms.monitoring.get',{stringKey});
    // V1 included an unused calculationSnapshot; V2 removed it and V3 keeps the same JSON projection.
    if(response.contractVersion!==1&&response.contractVersion!==2&&response.contractVersion!==3){
        throw new BmsBackendError(`Unsupported BMS monitoring API version: ${String(response.contractVersion??'missing')}.`);
    }
    return monitoringFrame(response.frame);
}
export type BmsAlarmFilters={stringKey?:string;includeCleared?:boolean;offset?:number;limit?:number;cursor?:string;alarm?:string;status?:string;cellIndex?:number;from?:string;to?:string};
export async function listBmsMonitoringAlarmPage(options:BmsAlarmFilters={}):Promise<BmsAlarmListResult>{
    const response=await bmsRpc<{alarms?:unknown;processorCheckpoint?:unknown;nextCursor?:unknown}>('bms.monitoring.alarms.list',options);
    if(!Array.isArray(response.alarms))throw new BmsBackendError('The backend omitted persisted alarm occurrences.');
    const raw=response.processorCheckpoint;
    const checkpoint=raw&&typeof raw==='object'?object(raw):null;
    return{alarms:response.alarms.map(alarmOccurrence),processorCheckpoint:checkpoint?{publicationGeneration:nullableString(checkpoint.publicationGeneration),publicationRevision:nullableNumber(checkpoint.publicationRevision),processedAt:nullableString(checkpoint.processedAt)}:null,nextCursor:nullableString(response.nextCursor)};
}
export type BmsAlarmHistoryClearResult = { deletedCount: number; deletedTransitionCount: number; deletedEmailCount: number };
/** Permanently delete closed alarm history; backend authorizes the platform administrator. */
export async function clearBmsAlarmHistory(): Promise<BmsAlarmHistoryClearResult> {
    const response = await bmsRpc<Partial<BmsAlarmHistoryClearResult>>('bms.monitoring.alarms.clearHistory', { confirm: true });
    const count = (value: unknown): number => {
        if (typeof value !== 'number' || !Number.isSafeInteger(value) || value < 0) {
            throw new BmsBackendError('The backend returned an invalid alarm history deletion result.');
        }
        return value;
    };
    return { deletedCount: count(response.deletedCount), deletedTransitionCount: count(response.deletedTransitionCount), deletedEmailCount: count(response.deletedEmailCount) };
}
export async function listBmsMonitoringAlarms(options:BmsAlarmFilters={}){return(await listBmsMonitoringAlarmPage(options)).alarms;}
/** Load every open occurrence; the backend caps each page at 200 records. */
export async function listOpenBmsMonitoringAlarmState(stringKey:string):Promise<BmsAlarmListResult>{
    const first=await listBmsMonitoringAlarmPage({stringKey,includeCleared:false,offset:0,limit:200});
    const result=[...first.alarms];
    let checkpoint=first.processorCheckpoint;
    for(let offset=200;result.length===offset;offset+=200){
        const page=await listBmsMonitoringAlarmPage({stringKey,includeCleared:false,offset,limit:200});
        if(checkpoint?.publicationGeneration!==page.processorCheckpoint?.publicationGeneration||checkpoint?.publicationRevision!==page.processorCheckpoint?.publicationRevision)checkpoint=null;
        result.push(...page.alarms);
        if(page.alarms.length<200)break;
    }
    return{alarms:result,processorCheckpoint:checkpoint};
}
export async function listOpenBmsMonitoringAlarms(stringKey:string):Promise<BmsAlarmOccurrence[]>{return(await listOpenBmsMonitoringAlarmState(stringKey)).alarms;}
export async function acknowledgeBmsMonitoringAlarm(occurrenceId:number){const response=await bmsRpc<{occurrenceId?:unknown;result?:unknown}>('bms.monitoring.alarms.acknowledge',{occurrenceId});return{occurrenceId:num(response.occurrenceId,occurrenceId),result:str(response.result,'UNKNOWN')};}

export const BMS_BAUD_RATES=[9600,19200,38400,57600,115200] as const;
export const BMS_DATA_BITS=[5,6,7,8] as const;
export const BMS_STOP_BITS=[1,1.5,2] as const;
export const BMS_PARITIES=['PARITY_NONE','PARITY_EVEN','PARITY_ODD','PARITY_MARK','PARITY_SPACE'] as const;
export type BmsBatchLogMode='ALL_CELL_RESULTS'|'SUMMARY_AND_FAILURES';
export type BmsSerialPort={id:string;alias:string;port:string;channel:string;baudRate:number;dataBits:number;stopBits:number;parity:string;batchAcquisition:boolean;responseTimeoutMs:number;moduleRestMs:number;batchLogMode:BmsBatchLogMode};
type SerialBridge={id:string;alias:string;enabled:boolean;portName:string;baudRate:number;databits:number;parity:string;stopbits:string;batchAcquisition?:boolean;responseTimeoutMs?:number;moduleRestMs?:number;batchLogMode?:BmsBatchLogMode};
function serialPort(v:SerialBridge):BmsSerialPort{return{id:v.id,alias:v.alias.trim()||v.id,port:v.portName,channel:v.id,baudRate:Number(v.baudRate),dataBits:Number(v.databits),parity:`PARITY_${v.parity}`,stopBits:v.stopbits==='TWO'?2:v.stopbits==='ONE_POINT_FIVE'?1.5:1,batchAcquisition:v.batchAcquisition??false,responseTimeoutMs:Number(v.responseTimeoutMs??100),moduleRestMs:Number(v.moduleRestMs??0),batchLogMode:v.batchLogMode??'SUMMARY_AND_FAILURES'};}
export async function listBmsSerialPorts(){const response=await bmsRpc<{bridges?:SerialBridge[]}>('bms.tools.serial.list');return(response.bridges??[]).map(serialPort);}
export async function updateBmsSerialPort(port:BmsSerialPort){const response=await bmsRpc<SerialBridge>('bms.tools.serial.update',{id:port.id,alias:port.alias,baudRate:Number(port.baudRate),databits:Number(port.dataBits),parity:port.parity,stopbits:`STOPBITS_${port.stopBits===1.5?'ONE_POINT_FIVE':port.stopBits===2?'TWO':'ONE'}`,...(port.batchAcquisition?{responseTimeoutMs:port.responseTimeoutMs,moduleRestMs:port.moduleRestMs,batchLogMode:port.batchLogMode}:{})});return serialPort(response);}
export async function updateAllBmsBatchTiming(responseTimeoutMs:number,moduleRestMs:number,batchLogMode:BmsBatchLogMode){const response=await bmsRpc<{bridges:SerialBridge[]}>('bms.tools.serial.batchTimingUpdate',{responseTimeoutMs,moduleRestMs,batchLogMode});return response.bridges.map(serialPort);}

export type BmsJournalLimits={maximumUseMiB:number;keepFreeMiB:number;maximumFileSizeMiB:number;maximumFiles:number;retentionDays:number;rateLimitIntervalSeconds:number;rateLimitBurst:number};
export async function getBmsJournalLimits(){return bmsRpc<BmsJournalLimits>('bms.tools.journal.status',{});}
export async function updateBmsJournalLimits(limits:BmsJournalLimits){return bmsRpc<BmsJournalLimits>('bms.tools.journal.configure',limits);}

export function getBmsJournalRequestTrace() {
    return bmsRpc<{ enabled: boolean }>('bms.tools.journal.requestTrace.status', {});
}

export function updateBmsJournalRequestTrace(enabled: boolean) {
    return bmsRpc<{ enabled: boolean }>('bms.tools.journal.requestTrace.configure', { enabled });
}

export type BmsTcpBridge={id:string;alias:string;enabled:boolean;ip:string;port:number};
export async function listBmsTcpBridges(){const response=await bmsRpc<{bridges?:BmsTcpBridge[]}>('bms.tools.tcp.list');return response.bridges??[];}
export function createBmsTcpBridge(bridge:BmsTcpBridge){return bmsRpc<BmsTcpBridge>('bms.tools.tcp.create',bridge);}
export function updateBmsTcpBridge(bridge:BmsTcpBridge){return bmsRpc<BmsTcpBridge>('bms.tools.tcp.update',bridge);}
export function deleteBmsTcpBridge(id:string){return bmsRpc<{deleted:boolean}>('bms.tools.tcp.delete',{id});}

export type BmsModbusServerTransport='TCP'|'SERIAL_RTU';
export type BmsModbusServerRuntimeState='DISABLED'|'STARTING'|'ACTIVE'|'ERROR';
export type BmsModbusServerPort={id:'modbus0'|'modbus1'|'modbus2';displayName:string;portName:string;serialFormat:string;available:boolean;selected:boolean;owner:'NONE'|'BMS_STRING'|'MODBUS_SERVER'|string;ownerIds:string[]};
export type BmsModbusRegisterMap={version:number;functionCode:number;stringStride:number;maxStringId:number;registersPerString:number;unavailableS32:string;configuredCellCountRelativeAddress?:number;firstCellRelativeAddress?:number;registersPerCell?:number;maxCellCount?:number;alarmActiveRelativeAddress:number;alarmValidityRelativeAddress:number;measurements:{relativeAddress:number;registerCount:number;type:'SIGNED_32';label:string;unit:string;scale:number}[];alarmBits:{bit:number;label:string;alarmType?:string}[]};
export type BmsModbusServerState={enabled:boolean;transport:BmsModbusServerTransport;unitId:number;bindAddress:string;tcpPort:number;serialPortId:string|null;runtimeState:BmsModbusServerRuntimeState;runtimeError:string|null;ports:BmsModbusServerPort[];registerMap?:BmsModbusRegisterMap;dataAlarmTypes?:string[]};
export type BmsModbusServerUpdate=Pick<BmsModbusServerState,'enabled'|'transport'|'unitId'|'tcpPort'|'serialPortId'> & Partial<Pick<BmsModbusServerState,'bindAddress'>>;
export function getBmsModbusServer(){return bmsRpc<BmsModbusServerState>('bms.tools.modbusServer.get');}
export function updateBmsModbusServer(config:BmsModbusServerUpdate){return bmsRpc<BmsModbusServerState>('bms.tools.modbusServer.update',config);}
export function updateBmsModbusAlarmMapping(dataAlarmTypes: string[]) {
	return bmsRpc<BmsModbusServerState>('bms.tools.modbusServer.updateAlarmMapping', {dataAlarmTypes});
}

export type BmsNetwork={id:string;name:string;interfaceName:string;available:boolean;connected:boolean;status:string;error?:string|null;ipAddress:string|null;subnetMask:string|null;gateway:string|null;dns:string|null;mode:string|null};
export async function listBmsNetworks(){const response=await bmsRpc<{networks?:BmsNetwork[]}>('bms.tools.network.list');return response.networks??[];}
export function updateBmsNetwork(config:BmsNetworkUpdateParams){return bmsRpc<BmsNetwork>('bms.tools.network.update',config);}

export type BmsTimeStatus={configuredServer:string|null;serverName:string|null;serverAddress:string|null;synchronized:boolean|null;ntpServiceActive:boolean|null;timezone:string|null;serviceState:string|null;currentTime:string|null;serverReachable:boolean|null;reachabilityError:string|null;packetCount:number|null;pollInterval:string|null;error:string|null};
function timeStatus(value:unknown):BmsTimeStatus{const status=object(value);return{configuredServer:nullableString(status.configuredServer),serverName:nullableString(status.serverName),serverAddress:nullableString(status.serverAddress),synchronized:nullableBoolean(status.synchronized),ntpServiceActive:nullableBoolean(status.ntpServiceActive),timezone:nullableString(status.timezone),serviceState:nullableString(status.serviceState),currentTime:nullableString(status.currentTime),serverReachable:nullableBoolean(status.serverReachable),reachabilityError:nullableString(status.reachabilityError),packetCount:nullableNumber(status.packetCount),pollInterval:nullableString(status.pollInterval),error:nullableString(status.error)};}
export async function getBmsTimeStatus(){return timeStatus(await bmsRpc<unknown>('bms.tools.time.status'));}
export async function configureBmsTime(serverIp:string){return timeStatus(await bmsRpc<unknown>('bms.tools.time.configure',{serverIp:serverIp.trim()}));}

export type BmsModemConfig={enabled:boolean;apn:string;username:string;passwordConfigured:boolean};
export type BmsModemStatus={status:string;signalStrength:number;signalDbm?:number;operator:string;ipAddress:string;connectionType:string;modemModel:string;imei:string;lastError:string|null};
export function getBmsModemStatus(){return bmsRpc<BmsModemStatus>('bms.tools.modem.status');}
export function getBmsModemConfig(){return bmsRpc<BmsModemConfig>('bms.tools.modem.config');}
export function updateBmsModemConfig(config:{apn:string;username:string;password:string}){return bmsRpc<{success:boolean}>('bms.tools.modem.update',config);}

export type DischargeEventStatus='PENDING'|'RUNNING'|'STOPPED'|'SUCCESS'|'FAILED'|'CHARGE_DETECTED';
export type DischargeEventType='BASELINE_CALIBRATION'|'SOH_CHECK';
export type DischargeCurrentDirection='NEGATIVE'|'POSITIVE';
export type BaselineCapacitySource='MEASURED_AH'|'BASELINE_EVENT'|'NOMINAL_CAPACITY';
export type DischargeEvent={id:number;strId:string;eventType:DischargeEventType;baselineEventId:number|null;current:number|null;rawCurrentA?:number|null;domainCurrentA?:number|null;currentDirection?:DischargeCurrentDirection|null;currentProvenance?:'EVENT_DIRECTION'|'LEGACY_UNKNOWN';usedAh:number|null;baselineUsedAh:number|null;baselineReferenceAh:number|null;nominalCapacityAh:number|null;baselineCapacitySource:BaselineCapacitySource|null;computedSoh:number|null;vcutoffSocPct:number|null;endpointReached:boolean;startedFull:boolean|null;activeBaseline:boolean;automaticMode:boolean;automaticStartCurrentA:number|null;automaticStopCurrentA?:number|null;sampleIntervalSeconds:number;timeScaleFactor:number;status:DischargeEventStatus;failureReason:string|null;startTime:string;endTime:string|null;createdAt:string;updatedAt:string};
export type DischargeConfig={available:false;readOnly:true}|{available:true;readOnly:true;id:number;dischargeCurrentDirection:DischargeCurrentDirection;automaticMode:boolean;automaticStartCurrentA:number;automaticStopCurrentA:number;sampleIntervalSeconds:number;timeScaleFactor:number;invalidSampleLimit:number;risingVoltageSampleLimit:number;updatedAt:string|null};
export type DischargeSample={id:number;eventId:number;strId:string;sampleTime:string;avgVoltageV:number|null;currentA:number|null;rawCurrentA?:number|null;domainCurrentA?:number|null;currentDirection?:DischargeCurrentDirection|null;currentProvenance?:'EVENT_DIRECTION'|'LEGACY_UNKNOWN';sampleValid?:boolean|null;deltaSeconds:number|null;usedAh:number|null;temperatureC:number|null};
export type SocCurvePoint={id:number;strId:string;sourceEventId:number;socPct:number;voltageV:number;sampleCount:number;active:boolean;createdAt:string};
function stringIndex(strId:string){const match=/^str(\d+)$/.exec(strId);if(!match)throw new Error(`Invalid BMS string ID: ${strId}`);return Number(match[1]);}
export async function listDischargeEvents(){const r=await bmsRpc<{events?:DischargeEvent[]}>('bms.tools.discharge.list');return r.events??[];}
export function getDischargeConfig(){return bmsRpc<DischargeConfig>('bms.tools.discharge.getConfig');}
export async function listDischargeSamples(eventId:number){const r=await bmsRpc<{samples?:DischargeSample[]}>('bms.tools.discharge.samples',{eventId});return r.samples??[];}
export async function getSocCurve(strId:string){const r=await bmsRpc<{points?:SocCurvePoint[]}>('bms.tools.discharge.curve',{stringIndex:stringIndex(strId)});return r.points??[];}

export type CalibrationEventStatus='DRAFT'|'ACTIVE'|'BLOCKED'|'REVALIDATION_REQUIRED'|'COMPLETED'|'ABORTED'|'CANCELLED';
export type CalibrationEventType='INITIAL_BASELINE'|'MONTHLY_INSPECTION'|'SIX_MONTH_INSPECTION'|'PERIODIC_DISCHARGE';
export type CalibrationStageState='NOT_STARTED'|'READY'|'ACTIVE'|'BLOCKED'|'REVALIDATION_REQUIRED'|'COMPLETED'|'SKIPPED'|'FAILED';
export type CalibrationActionCode='COMPLETE_STAGE'|'COMPLETE_WITH_GAPS'|'REVALIDATE_STAGE'|'SKIP_STAGE'|'FAIL_STAGE'|'ABORT_EVENT';
export type CalibrationAllowedAction={actionCode:CalibrationActionCode;label:string;intent:'PRIMARY'|'WARNING'|'DANGER';enabled:boolean;disabledReason:string|null;requiresReason:boolean;requiresAcknowledgement:boolean;acknowledgementItems:string[]};
export type CalibrationStage={calibrationStageId:number;calibrationEventId:number;order:number;type:string;state:CalibrationStageState;properties:Record<string,unknown>|null;result:string|null;blockerCode:string|null;blockerDetail:unknown;startedAt:string|null;completedAt:string|null;completedBy:string|null;acceptedAction:string|null;acceptedReason:string|null;acceptedActor:string|null;acceptedAt:string|null;acknowledgedGaps:string[]};
export type CalibrationProcessRuntime={snapshotGeneration:string|null;snapshotSequence:number|null;lastCapturedAt:string|null;lastCurrentMeasuredAt:string|null;lastDomainCurrentA:number|null;lastPeriodicPersistedAt:string|null;qualitySignature:string|null;checkpoint:Record<string,unknown>;latestMeasurement:Record<string,unknown>;blockers:string[];recommendation:string|null;createdAt:string|null;updatedAt:string|null};
export type CalibrationDischargeSafetyTrigger={cellIndex:number;voltageV:number};
export type CalibrationDischargeCellState={lastVoltageV:number|null;lastRawUsedAh:number|null;cutoffReached:boolean|null;cutoffVoltageV:number|null;cellUsableCapacityAh:number|null};
export type CalibrationDischargeRuntime={lastDeltaAh:number|null;rawUsedAh:number|null;officialUsedAh:number|null;nextDodMilestonePercent:number|null;perCellState:Record<string,CalibrationDischargeCellState>;crossedCellCount:number|null;configuredCellCount:number|null;stringSafeUsableCapacityAh:number|null;allCellsEndpointAh:number|null;safetyState:'CLEAR'|'LATCHED'|'STOP_CONFIRMED'|null;safetyTriggeredAt:string|null;frozenUsedAh:number|null;safetyTriggerCells:CalibrationDischargeSafetyTrigger[];canConfirmDischargeStopped:boolean;createdAt:string|null;updatedAt:string|null};
export type CalibrationProcess={calibrationProcessId:number;calibrationEventId:number;calibrationStageId:number;order:number;attemptNumber:number;type:string;state:'NOT_STARTED'|'ACTIVE'|'BLOCKED'|'COMPLETED'|'FAILED';samplingPolicy:string;configuration:Record<string,unknown>|null;runtime:CalibrationProcessRuntime|null;dischargeRuntime:CalibrationDischargeRuntime|null;/** @deprecated One-release backend compatibility envelope. Use configuration/runtime/dischargeRuntime. */properties?:Record<string,unknown>|null;startedAt:string|null;completedAt:string|null};
export type CalibrationReferenceCurve={calibrationEventId:number;stringId:string;calibrationStageId:number;calibrationProcessId:number;processAttemptNumber:number;curveSchemaVersion?:number;capacityReferenceAh:number;stringSafeUsableCapacityAh:number;allCellsEndpointAh:number;cellCount:number;pointCount:number;publishedAt:string|null;selectedAt?:string|null;activeBaseline:boolean};
export type CalibrationCurvePoint={cellIndex:number;pointOrder:number;calibrationSampleId:number;milestonePercent:number;normalizedActualDodPercent:number;dischargedAh:number;cellVoltageV:number;cellTemperatureC:number|null;cellResistanceUohm:number|null;cellSocPct:number|null;cellSohPct:number|null;stringVoltageV:number|null;averageVoltageV:number|null;quality:string;usable:boolean};
export type CalibrationCurvePointPage={referenceCurve:CalibrationReferenceCurve;offset:number;limit:number;total:number;points:CalibrationCurvePoint[]};
/** Bounded automatic assessment persisted in a MONTHLY_INSPECTION stage checkpoint. */
export type MonthlyInspectionAssessment={snapshotSequence:number|null;midpointVoltageV:number|null;stringVoltageV:number|null;floatCurrentA:number|null;floatCurrentPass:boolean|null;previousMonthlyEventId:number|null;previousMonthlyFloatCurrentA:number|null;previousMonthlyMeasuredAt:number|null;relativeDeviationPercent:number|null;comparisonResult:'PASS'|'FAIL'|'UNAVAILABLE'|'NOT_COMPARABLE_ZERO'|null;ambientTemperatureC:number|null;ambientTemperaturePass:boolean|null};
export function monthlyInspectionAssessment(properties:Record<string,unknown>|null):MonthlyInspectionAssessment{const value=properties??{};const finite=(key:string)=>typeof value[key]==='number'&&Number.isFinite(value[key])?value[key] as number:null;const boolean=(key:string)=>typeof value[key]==='boolean'?value[key] as boolean:null;const comparison=value.comparisonResult;return{snapshotSequence:finite('snapshotSequence'),midpointVoltageV:finite('midpointVoltageV'),stringVoltageV:finite('stringVoltageV'),floatCurrentA:finite('floatCurrentA'),floatCurrentPass:boolean('floatCurrentPass'),previousMonthlyEventId:finite('previousMonthlyEventId'),previousMonthlyFloatCurrentA:finite('previousMonthlyFloatCurrentA'),previousMonthlyMeasuredAt:finite('previousMonthlyMeasuredAt'),relativeDeviationPercent:finite('relativeDeviationPercent'),comparisonResult:comparison==='PASS'||comparison==='FAIL'||comparison==='UNAVAILABLE'||comparison==='NOT_COMPARABLE_ZERO'?comparison:null,ambientTemperatureC:finite('ambientTemperatureC'),ambientTemperaturePass:boolean('ambientTemperaturePass')};}
export type CalibrationEventSummary={calibrationEventId:number;stringId:string;eventType:CalibrationEventType;status:CalibrationEventStatus;currentStageId:number|null;eventVersion:number;measurementRevision:number;createdBy:string;createdByName:string;createdAt:string;closedAt:string|null};
export type CalibrationEventDetail=CalibrationEventSummary&{referenceCalibrationEventId?:number|null;configuration:{eventType:CalibrationEventType;stringKey:string;currentDirection:DischargeCurrentDirection;cellCount?:number;ratedCapacityAh?:number;referenceBaselineAh?:number|null;targetDodPercent?:number|null;boostVoltagePerCell?:number;floatVoltagePerCell?:number;floatVoltageTolerancePerCellV?:number|null;boostVoltageTolerancePerCellV?:number|null;chargeCurrentLimitA?:number;safetyFloorVoltagePerCell?:number;floatStableDurationMinutes?:number;floatVoltageToleranceV?:number;floatCurrentMinA?:number;floatCurrentMaxA?:number;[key:string]:unknown};blockers:string[];missingEvidence:string[];stages:CalibrationStage[];processes:CalibrationProcess[];referenceCurve:CalibrationReferenceCurve|null;allowedActions:CalibrationAllowedAction[]};
/** Persisted measurement snapshot returned by bms.calibration.samples. */
export type CalibrationCellSample={cellIndex:number;voltageV:number|null;temperatureC:number|null;resistanceUohm:number|null;socPct:number|null;socMethod:string|null;sohPct:number|null;sohMethod:string|null;quality:string|null;availabilityWarning:string|null};
export type CalibrationSample={sampleId:number;calibrationEventId:number;calibrationStageId:number;calibrationProcessId:number|null;processAttemptNumber:number|null;snapshotGeneration:string;snapshotSequence:number;measurementTime:string|null;persistenceReason:string|null;quality:string|null;blockerReason:string|null;rawCurrentA:number|null;domainCurrentA:number|null;currentDirection:DischargeCurrentDirection|null;mappingVersion:number|null;currentMeasuredAt:string|null;currentQuality:string|null;stringVoltageV:number|null;midpointVoltageV:number|null;averageVoltageV:number|null;ambientTemperatureC:number|null;averageCellTemperatureC:number|null;deltaSeconds:number|null;deltaAh:number|null;rawUsedAh:number|null;representativeDischargeTemperatureC:number|null;temperatureFactorKc:number|null;correctedUsedAh:number|null;socPct:number|null;socMethod:string|null;dodPct:number|null;floatTargetVoltageV:number|null;boostTargetVoltageV:number|null;createdAt:string|null;cells:CalibrationCellSample[];usedConfig?:Record<string,string|number>};
export type CalibrationManualCompletionMeasurement = {
	measuredAt: string;
	quality: string;
	stringVoltageV?: number | null;
	currentA?: number | null;
	ambientTemperatureC?: number | null;
	criteria?: Array<{ label: string; unit: string; actual?: number | null; minimum?: number | null;
		maximum?: number | null; met?: boolean | null }>;
};
export type CalibrationManualCompletionPreview = CalibrationManualCompletionMeasurement & {
	snapshotGeneration: string;
	snapshotSequence: number;
	blockers: string[];
	canComplete: boolean;
};
export type CalibrationTransition={transitionId:number;calibrationEventId:number;calibrationStageId:number;fromState:string|null;toState:string;action:string;reason:string|null;actorId:string|null;actorName:string|null;evidence:unknown;resultingEventVersion:number;transitionOrder:number;occurredAt:string|null};
export type CalibrationManualEvidence={evidenceId:number;calibrationEventId:number;calibrationStageId:number;evidenceType:string;status:string;numericValue:number|null;textValue:string|null;unit:string|null;instrumentId:string|null;instrumentResolution:number|null;instrumentAccuracy:number|null;calibrationReference:string|null;actorId:string|null;actorName:string|null;note:string|null;externalReference:string|null;calibrationSampleId:number|null;recordedAt:string|null};
export type CalibrationReportHistory={reportSchemaVersion:number;data:unknown;generatedAt:string|null;generatedBy:string|null}|null;
export type CalibrationRemainingCapacityEstimate = {
	method: 'FROZEN_BASELINE_VOLTAGE_V1';
	status: 'ESTIMATED' | 'INSUFFICIENT_EVIDENCE';
	remainingCapacityAh: number | null;
	limitingCellIndex: number | null;
	minimumEstimatedSohPct: number | null;
	baselineRunId: number | null;
	sampleId: number;
};
export type CalibrationHistory={transitions:CalibrationTransition[];evidence:CalibrationManualEvidence[];report:CalibrationReportHistory};
export type CreateCalibrationEventInput={stringIndex:number;currentDirection:DischargeCurrentDirection}&({eventType:'MONTHLY_INSPECTION'}|{eventType:'SIX_MONTH_INSPECTION';targetDodPercent:number}|{eventType:'INITIAL_BASELINE';dischargeMethod:'C10'|'C5';dischargeEndpointMode:'FULL_CUTOFF';chargeCurrentLimitA?:number});
export type AppendCalibrationEvidenceInput={calibrationEventId:number;calibrationStageId:number;expectedEventVersion:number;evidenceType:string;status:'RECORDED'|'PASS'|'FAIL'|'MISSING_NOT_AVAILABLE'|'NOT_APPLICABLE'|'DATA_INVALID';numericValue?:number;textValue?:string;unit?:string;note?:string;calibrationSampleId?:number};
export type ConfigureCalibrationDemoTimeScaleInput={calibrationEventId:number;calibrationStageId:number;expectedEventVersion:number;demoTimeScaleFactor:1|60};
export type ConfigureCalibrationFloatStablePolicyInput={calibrationEventId:number;calibrationStageId:number;expectedEventVersion:number;floatStableDurationMinutes:number;floatVoltageToleranceV:number;floatCurrentMinA:number;floatCurrentMaxA:number};
export type ConfigureActiveFloatCurrentRangeInput={calibrationEventId:number;calibrationStageId:number;calibrationProcessId:number;processAttemptNumber:number;expectedEventVersion:number;floatCurrentMinA:number;floatCurrentMaxA:number;reason:string};
export type ConfigureActiveVocDeadbandInput={calibrationEventId:number;calibrationStageId:number;calibrationProcessId:number;processAttemptNumber:number;expectedEventVersion:number;vocCurrentDeadbandA:number;reason:string};
export type ConfigureCalibrationDischargeSafetyFloorInput={calibrationEventId:number;calibrationStageId:number;expectedEventVersion:number;safetyFloorVoltagePerCell:number};
export type ConfigureCalibrationDischargeMonitorInput={calibrationEventId:number;calibrationStageId:number;expectedEventVersion:number;safetyFloorVoltagePerCell:number;maxWrongCurrentDirectionSamples:number};
export async function listCalibrationEvents(stringIndex?:number){const response=await bmsRpc<{events?:CalibrationEventSummary[]}>('bms.calibration.list',stringIndex===undefined?{}:{stringIndex});return response.events??[];}
export function selectCalibrationBaseline(stringIndex: number, calibrationEventId: number) {
	return bmsRpc<CalibrationEventDetail>('bms.calibration.selectBaseline', { stringIndex, calibrationEventId });
}
export function getCalibrationEvent(calibrationEventId:number){return bmsRpc<CalibrationEventDetail>('bms.calibration.get',{calibrationEventId});}
export async function loadCalibrationSamples(calibrationEventId:number){const response=await bmsRpc<{samples?:CalibrationSample[]}>('bms.calibration.samples',{calibrationEventId});return response.samples??[];}
export function loadCalibrationHistory(calibrationEventId:number){return bmsRpc<CalibrationHistory>('bms.calibration.history',{calibrationEventId});}
export function createCalibrationEvent(input:CreateCalibrationEventInput){return bmsRpc<CalibrationEventDetail>('bms.calibration.create',input);}
export function startCalibrationEvent(calibrationEventId:number,expectedEventVersion:number){return bmsRpc<CalibrationEventDetail>('bms.calibration.start',{calibrationEventId,expectedEventVersion});}
export function appendCalibrationEvidence(input:AppendCalibrationEvidenceInput){return bmsRpc<CalibrationEventDetail>('bms.calibration.appendEvidence',input);}
export function configureCalibrationDemoTimeScale(input:ConfigureCalibrationDemoTimeScaleInput){return bmsRpc<CalibrationEventDetail>('bms.calibration.configureDemoTimeScale',input);}
export function configureCalibrationFloatStablePolicy(input:ConfigureCalibrationFloatStablePolicyInput){return bmsRpc<CalibrationEventDetail>('bms.calibration.configureFloatStablePolicy',input);}
export function configureActiveCalibrationFloatCurrentRange(input:ConfigureActiveFloatCurrentRangeInput){return bmsRpc<CalibrationEventDetail>('bms.calibration.configureActiveFloatCurrentRange',{...input,reason:input.reason.trim()});}
export function configureActiveCalibrationVocDeadband(input:ConfigureActiveVocDeadbandInput){return bmsRpc<CalibrationEventDetail>('bms.calibration.configureActiveVocDeadband',{...input,reason:input.reason.trim()});}
export function configureCalibrationDischargeSafetyFloor(input:ConfigureCalibrationDischargeSafetyFloorInput){return bmsRpc<CalibrationEventDetail>('bms.calibration.configureDischargeSafetyFloor',input);}
export function configureCalibrationDischargeMonitor(input:ConfigureCalibrationDischargeMonitorInput){return bmsRpc<CalibrationEventDetail>('bms.calibration.configureDischargeMonitor',input);}
export function loadCalibrationCurvePoints(input:{calibrationEventId:number;calibrationProcessId:number;processAttemptNumber:number;cellIndex?:number;offset?:number;limit?:number}){return bmsRpc<CalibrationCurvePointPage>('bms.calibration.curvePoints',input);}
export function executeCalibrationStageAction(calibrationEventId:number,calibrationStageId:number,actionCode:CalibrationActionCode,expectedEventVersion:number,reason?:string,acknowledgedEvidence:string[]=[]){return bmsRpc<CalibrationEventDetail>('bms.calibration.executeStageAction',{calibrationEventId,calibrationStageId,actionCode,expectedEventVersion,...(reason?.trim()?{reason:reason.trim()}:{}),acknowledgedEvidence});}
export function redoCalibrationStage(calibrationEventId:number,calibrationStageId:number,expectedEventVersion:number,reason:string){return bmsRpc<CalibrationEventDetail>('bms.calibration.redoStage',{calibrationEventId,calibrationStageId,expectedEventVersion,reason:reason.trim()});}
export function startCalibrationProcess(calibrationEventId:number,calibrationStageId:number,calibrationProcessId:number,expectedEventVersion:number){return bmsRpc<CalibrationEventDetail>('bms.calibration.startProcess',{calibrationEventId,calibrationStageId,calibrationProcessId,expectedEventVersion});}
export function previewManualCalibrationCompletion(calibrationEventId: number, calibrationStageId: number,
	calibrationProcessId: number, expectedEventVersion: number) {
	return bmsRpc<CalibrationManualCompletionPreview>('bms.calibration.previewManualCompletion',
		{ calibrationEventId, calibrationStageId, calibrationProcessId, expectedEventVersion });
}
export function completeCalibrationProcess(calibrationEventId: number, calibrationStageId: number,
	calibrationProcessId: number, expectedEventVersion: number, reason?: string,
	reviewedSnapshot?: Pick<CalibrationManualCompletionPreview, 'snapshotGeneration' | 'snapshotSequence'>) {
	return bmsRpc<CalibrationEventDetail>('bms.calibration.completeProcess',
		{ calibrationEventId, calibrationStageId, calibrationProcessId, expectedEventVersion,
			...(reason?.trim() ? { reason: reason.trim() } : {}), ...reviewedSnapshot });
}
export function confirmCalibrationDischargeStopped(calibrationEventId:number,calibrationStageId:number,calibrationProcessId:number,expectedEventVersion:number){return bmsRpc<CalibrationEventDetail>('bms.calibration.confirmDischargeStopped',{calibrationEventId,calibrationStageId,calibrationProcessId,expectedEventVersion});}

export type EmailSettings={enabled:boolean;host:string;port:number;security:'plain'|'starttls'|'tls';username:string;passwordConfigured:boolean;senderAddress:string;senderName:string;recipients:string[];categories:string[];sendRecovery:boolean;reminderMinutes:number};
export type EmailDeliveryStatus = {
    eventKey: string; active: boolean; lastSentAt: number; lastDeliveryStatus: string; updatedAt: number;
    occurrenceId?: string; stringKey?: string; alarmType?: string; cellIndex?: number | null;
    recipient?: string; kind?: string; attempts?: number; nextAttemptAt?: number | null;
    reminderDueAt?: number | null; errorCode?: string | null;
};
export function getEmailSettings(){return bmsRpc<EmailSettings>('bms.email.get');}
export function saveEmailSettings(settings:EmailSettings,password?:string){const{passwordConfigured:_,...payload}=settings;return bmsRpc<EmailSettings>('bms.email.save',{...payload,...(password===undefined?{}:{password})});}
export async function testEmail(subject:string,body:string){const r=await bmsRpc<{message?:unknown}>('bms.email.test',{subject,body});if(typeof r.message!=='string')throw new Error('OpenEMS returned an invalid test-email response.');return r.message;}
export async function getEmailStatus(){const r=await bmsRpc<{events?:EmailDeliveryStatus[]}>('bms.email.status');return r.events??[];}

export type WifiNetwork={ssid:string;bssid:string;signal:number;security:string;inUse:boolean;known:boolean};
export type WifiStatus={connected:boolean;ip?:string;interface?:string};
export type MaintenanceString={stringIndex:number;stringName:string;cellQty:number;startTaUnitId:number};
export type IrTaskStatus={type?:string;state:string;bridgeId?:string|null;serialPort?:string|null;startId?:number;endId?:number;currentId?:number;nextId?:number;scanLoops?:number|null;currentLoop?:number|null;running:boolean;exitCode?:number;startedAt?:string;finishedAt?:string;error?:string;activeIds:number[];missingIds:number[];intermittentIds?:number[];scanResults?:{loop:number;activeIds:number[];missingIds:number[]}[];activatedIds:number[];notActivatedIds:number[];output:string[]};
export type TcTaskStatus={type?:string;state:string;bridgeId?:string|null;slaveId:number;running:boolean;exitCode?:number;startedAt?:string;finishedAt?:string;error?:string;transformerRange?:number|null;transformerRangeAmps?:number|null;calibrationSigned?:number|null;calibrationRaw?:number|null;firstCurrentSignedRaw?:number|null;latestCurrentRaw?:number|null;latestCurrentSignedRaw?:number|null;latestCurrentAmps?:number|null;currentSampleIndex:number;successfulCurrentSamples:number;currentChanged:boolean;output:string[]};
export type AddressTaskStatus={type?:string;state:string;running:boolean;moduleType?:'TA'|'TC';oldId?:number;newId?:number;phase?:string;verification?:string;bridgeId?:string;serialPort?:string;error?:string;output:string[]};
export type GpioOutput={stringIndex:number;ioIndex:number;gpioNumber:number;alarmValue:number;normalValue:number;direction:'output';alarm:boolean|null;alarmSourceState?:'ACTIVE'|'INACTIVE'|'UNKNOWN'|'STRING_NOT_FOUND';synchronized?:boolean;alarmRegisterValue?:number|null;alarmChannelId?:string|null;alarmReadError?:string|null;alarmReadAt?:number|null;desiredValue?:number|null;lastWrittenValue?:number|null;lastDirection?:string|null;lastError?:string|null;updatedAt?:number};
export type GpioBusyResource={resource:string;pid:number|null;processName:string;user:string|null};
export type GpioStatus={scriptPath:string;strings:Record<string,GpioOutput>;requestedMode?:'GPIO'|'UART3'|null;activeMode?:'GPIO'|'UART3'|'UNKNOWN';confirmed?:boolean;changed?:boolean;checkedAt?:string;errorCode?:string|null;message?:string|null;busyResources?:GpioBusyResource[];rollbackConfirmed?:boolean|null;gpio?:Record<string,{number:number;exported:boolean}>;uart?:{device:string;driverBound:boolean;baudRate:number|null}};
export function getWifiStatus(){return bmsRpc<WifiStatus>('bms.tools.maintenance.wifi',{action:'status'});}
export async function scanWifi(){const r=await bmsRpc<WifiNetwork[]|{networks?:WifiNetwork[]}>('bms.tools.maintenance.wifi',{action:'scan'});return Array.isArray(r)?r:r.networks??[];}
export function connectWifi(ssid:string,bssid:string,password?:string){return bmsRpc('bms.tools.maintenance.wifi',{action:'connect',ssid,bssid,...(password?{password}:{})});}
export function rebootBms(){return bmsRpc('bms.tools.system.reboot');}
export async function restartBmsKiosk(){
    // Recovery must not reuse an unresponsive cached browser connection.
    // Submit once through a fresh transport; never retry an accepted system action.
    resetBmsConnection();
    const result = await bmsRpc<{accepted?: boolean}>('bms.tools.system.restartKiosk');
    if (result.accepted !== true) throw new Error('The kiosk browser restart was not accepted.');
}
export function getMaintenanceStatus<T extends IrTaskStatus|TcTaskStatus|AddressTaskStatus>(session?:1|2){return bmsRpc<T>('bms.tools.maintenance.status',session===undefined?{}:{session});}
export const DEFAULT_TA_SCAN_TIMEOUT_MS = 200;

export function startIrTask(action:'activate'|'scan',bridgeId:string,startId:number,endId:number,loops=1,moduleRestMs=0,responseTimeoutMs=DEFAULT_TA_SCAN_TIMEOUT_MS,session?:1|2){return bmsRpc<IrTaskStatus>(action==='activate'?'bms.tools.maintenance.irActivate':'bms.tools.maintenance.irScan',{bridgeId,startId,endId,...(session===undefined?{}:{session}),...(action==='scan'?{loops,moduleRestMs,responseTimeoutMs}:{})});}
export function stopMaintenanceTask<T extends IrTaskStatus|TcTaskStatus|AddressTaskStatus>(session?:1|2){return bmsRpc<T>('bms.tools.maintenance.stop',session===undefined?{}:{session});}
export type BmsExportRetention = {
    enabled: boolean; days: number; nextRunAt: string | null; lastRunAt: string | null;
    expiredCount: number; deleted: number; skipped: number; failed: number;
    files: Array<{ filename: string; stringIndex: number; format: string; createdAt: string; bytes: number; expired: boolean }>;
};
export function getBmsExportRetention() {
    return bmsRpc<BmsExportRetention>('bms.tools.maintenance.exports.get', {});
}
export function saveBmsExportRetention(enabled: boolean, days: number) {
    return bmsRpc<BmsExportRetention>('bms.tools.maintenance.exports.save', { enabled, days });
}
export function deleteExpiredBmsExports() {
    return bmsRpc<BmsExportRetention>('bms.tools.maintenance.exports.deleteExpired', { confirmed: true });
}
export type BmsHistoryRetention = {
    enabled: boolean; days: number; nextRunAt: string | null; lastRunAt: string | null;
    expiredCount: number; deleted: number;
};
export function getBmsHistoryRetention() {
    return bmsRpc<BmsHistoryRetention>('bms.tools.maintenance.historyRetention.get', {});
}
export function saveBmsHistoryRetention(enabled: boolean, days: number) {
    return bmsRpc<BmsHistoryRetention>('bms.tools.maintenance.historyRetention.save', { enabled, days });
}
export function deleteExpiredBmsHistory() {
    return bmsRpc<BmsHistoryRetention>('bms.tools.maintenance.historyRetention.deleteExpired', { confirmed: true });
}
export function getBmsIdleReturnSettings(){return bmsRpc<import('./bms-idle-return').IdleReturnSettings>('bms.tools.maintenance.idleReturn.get',{});}
export function saveBmsIdleReturnSettings(settings:import('./bms-idle-return').IdleReturnSettings){return bmsRpc<import('./bms-idle-return').IdleReturnSettings>('bms.tools.maintenance.idleReturn.save',settings);}
export function startTcTask(action:'read-range'|'write-range'|'read-current',bridgeId:string,value?:number){return bmsRpc<TcTaskStatus>('bms.tools.maintenance.tc',{bridgeId,action:`tc-${action}`,...(value===undefined?{}:{value})});}
export function startAddressChangeTask(bridgeId:string,moduleType:'TA'|'TC',oldId:number,newId:number){return bmsRpc<AddressTaskStatus>('bms.tools.maintenance.addressChange',{bridgeId,moduleType,oldId,newId});}
export function getGpioStatus(){return bmsRpc<GpioStatus>('bms.tools.maintenance.gpio',{action:'status'});}
export function switchGpioMode(mode:'GPIO'|'UART3'){return bmsRpc<GpioStatus>('bms.tools.maintenance.gpio',{action:'switch',mode});}
export function saveGpioStatus(string1AlarmValue:number,string2AlarmValue:number,string1Direction:'input'|'output',string2Direction:'input'|'output'){return bmsRpc<GpioStatus>('bms.tools.maintenance.gpio',{action:'save',string1AlarmValue,string2AlarmValue,string1Direction,string2Direction});}
export async function listMaintenanceStrings(){const r=await bmsRpc<{strings?:MaintenanceString[]}>('bms.strings.list');return(r.strings??[]).filter(v=>Number.isInteger(v.stringIndex)&&v.stringIndex>0&&Number.isInteger(v.cellQty)&&v.cellQty>0&&Number.isInteger(v.startTaUnitId));}
export async function importBmsConfiguration(file:File){const body=new FormData();body.append('file',file);const response=await fetch(bmsRestPath('/rest/csv_export'),{method:'POST',body});if(!response.ok)throw new Error(await response.text());}
export function exportBmsConfigurationUrl(){const timestamp=new Date().toISOString().replace(/[:.]/g,'-');return bmsRestPath(`/rest/csv_export?fileName=config_backup_${timestamp}.csv`);}
export async function resetBmsConfiguration(){const response=await fetch(bmsRestPath('/rest/reset'),{method:'POST'});const result=await response.json();if(!response.ok||!result.success)throw new Error(result.error||'Unknown error');return result;}

export function changeBmsPassword(oldPassword:string,newPassword:string){return bmsRpc('platformChangePassword',{oldPassword,newPassword});}
export async function getSiteName(){const r=await bmsRpc<{siteName?:unknown}>('bms.site.get');if(typeof r.siteName!=='string'||!r.siteName.trim())throw new Error('OpenEMS returned an invalid site name.');return r.siteName;}
export async function setSiteName(siteName:string){const r=await bmsRpc<{siteName?:unknown}>('bms.site.set',{siteName});if(typeof r.siteName!=='string'||!r.siteName.trim())throw new Error('OpenEMS returned an invalid site name.');return r.siteName;}

export type LegacyScheduleStatus='pending'|'running'|'finished'|'stopped'|'failed';
export type LegacySchedule={id:string;stringId:string;startTime:number;endTime:number|null;ratedCurrent:number;realTimeCurrent:number|null;soh:number|null;status:LegacyScheduleStatus;createdAt:number;updatedAt:number};
type LegacyScheduleDto={id:number;strId:string;startTime:string;endTime:string|null;current:number|null;soh:number|null;state?:string|null;dischargeState?:number|null;DischargeState?:number|null};
function scheduleDate(value:string|null){if(!value)return null;if(value.includes('Z')||value.includes('+'))return new Date(value).getTime();const[d,t]=value.split('T');if(!d||!t)return null;const[y,m,day]=d.split('-').map(Number),[hh,mm,ss='0']=t.split(':');const date=new Date(y,m-1,day,Number(hh),Number(mm),Number(ss));return Number.isNaN(date.getTime())?null:date.getTime();}
function scheduleStatus(value:string|number|null|undefined):LegacyScheduleStatus{if(typeof value==='number')return({1:'pending',2:'running',3:'stopped',4:'finished',5:'failed'}as Record<number,LegacyScheduleStatus>)[value]??'pending';switch(String(value??'').toUpperCase()){case'RUNNING':return'running';case'STOPPED':return'stopped';case'FINISHED':case'SUCCESS':return'finished';case'FAILED':return'failed';default:return'pending'}}
function scheduleFromDto(dto:LegacyScheduleDto):LegacySchedule{const now=Date.now();return{id:String(dto.id),stringId:dto.strId,startTime:scheduleDate(dto.startTime)??now,endTime:scheduleDate(dto.endTime),ratedCurrent:dto.current??0,realTimeCurrent:dto.current,soh:dto.soh==null?null:dto.soh<=1?dto.soh*100:dto.soh,status:scheduleStatus(dto.state??dto.dischargeState??dto.DischargeState),createdAt:now,updatedAt:now}}
export async function listLegacySohSchedules(stringId:string){const response=await fetch(bmsRestPath('/rest/soh-schedule/get-list'));const result=await response.json()as{success?:boolean;data?:LegacyScheduleDto[]};if(!response.ok||!result.success)return[];return(result.data??[]).filter(item=>item.strId===stringId).map(scheduleFromDto).sort((a,b)=>b.startTime-a.startTime);}
export async function createLegacySohSchedule(stringId:string,startTime:Date,ratedCurrent?:number){const query=new URLSearchParams({strId:stringId,startTime:startTime.toISOString()});if(Number.isFinite(ratedCurrent))query.set('current',String(ratedCurrent));const response=await fetch(bmsRestPath(`/rest/soh-schedule/create?${query.toString()}`),{method:'POST'});if(!response.ok)throw new Error('Failed to create schedule.');return listLegacySohSchedules(stringId);}
export async function stopLegacySohSchedule(stringId:string,scheduleId:string){const response=await fetch(bmsRestPath(`/rest/soh-schedule/stop?id=${encodeURIComponent(scheduleId)}`),{method:'POST'});if(!response.ok)throw new Error('Failed to stop schedule.');return listLegacySohSchedules(stringId);}

// Asset Management profiles are persisted by the BMS backend. Empty DB rows
// return null; callers must not substitute browser storage.
export type BmsAssetSiteResult = { profile: BmsSiteProfile | null; updatedAt: string | null };
export type BmsAssetTestReference = {
    eventId: number; eventType: 'INITIAL_BASELINE' | 'SIX_MONTH_INSPECTION'; approvedAt: string;
    vocV: number | null; floatVoltageV: number | null; floatCurrentA: number | null;
    averageResistanceUohm: number | null; averageCellTemperatureC: number | null;
    socPct: number | null; sohPct: number | null;
};
export type BmsAssetStringConfiguration = {
    versionId: string; manufacturer: string | null; ratedCapacity: number | null; cellQty: number;
    nominalCellVoltageV?: NominalCellVoltageV | null; ratedVoltageV: RatedStringVoltageV | null; chargeCurrentLimitA: number | null;
    floatVoltage: number | null; boostVoltage: number | null;
    floatVoltageToleranceV: number; boostVoltageToleranceV: number;
};
export type BmsAssetStringResult = {
    stringId: string; profile: BmsDeviceProfile | null; updatedAt: string | null;
    configuration?: BmsAssetStringConfiguration;
    reference?: BmsAssetTestReference | null;
};
export type BmsAssetSaveResult = {
    siteProfile: BmsSiteProfile; stringProfile?: BmsDeviceProfile; updatedAt: string;
    configuration?: BmsAssetStringConfiguration;
};
export type BmsSohHistoryPoint = { soh: number; measuredAt: string; source: string; sourceEventId?: number | null };
export function getBmsAssetSite(): Promise<BmsAssetSiteResult> {
	return bmsRpc<BmsAssetSiteResult>('bms.assets.site.get');
}
export function getBmsAssetString(stringIndex: number): Promise<BmsAssetStringResult> {
	return bmsRpc<BmsAssetStringResult>('bms.assets.string.get', { stringIndex });
}
export function updateBmsAssetEditLease(action: 'acquire' | 'release', leaseId?: string) {
	return bmsRpc<{ leaseId?: string }>('bms.assets.editLease', { action, ...(leaseId ? { leaseId } : {}) });
}
export function saveBmsAssetProfiles(leaseId: string, siteProfile: BmsSiteProfile, stringIndex?: number, stringProfile?: BmsDeviceProfile): Promise<BmsAssetSaveResult> {
	return bmsRpc<BmsAssetSaveResult>('bms.assets.save', {
		leaseId, siteProfile,
		...(stringIndex !== undefined && stringProfile ? { stringIndex, stringProfile } : {})
	});
}
export async function listBmsAssetSohHistory(stringIndex: number, limit = 50): Promise<BmsSohHistoryPoint[]> {
	const response = await bmsRpc<{ points?: BmsSohHistoryPoint[] }>('bms.assets.sohHistory.list', { stringIndex, limit });
	return response.points ?? [];
}
