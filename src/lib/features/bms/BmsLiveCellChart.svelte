<script lang="ts">
	import { onDestroy } from 'svelte';
	import * as echarts from 'echarts';
	import type { BmsCellTelemetry } from '$lib/services/bms-api';

	type CellMode='voltage'|'temperature'|'soc';
	let { mode, cells, stringCurrent }: { mode:CellMode; cells:BmsCellTelemetry[]; stringCurrent:number|null }=$props();
	let chartElement:HTMLDivElement;
	let chart:echarts.ECharts|null=null;
	let observer:ResizeObserver|null=null;
	let definition=$derived.by(()=>{
		if(mode==='voltage')return{leftName:'Voltage (V)',rightName:'Resistance (µΩ)',left:cells.map(cell=>cell.voltage),right:cells.map(cell=>cell.resistance),leftColor:'#2f70cf',rightColor:'#dc8b2b'};
		if(mode==='temperature')return{leftName:'Temperature (°C)',rightName:'Power (W)',left:cells.map(cell=>cell.temperature),right:cells.map(cell=>cell.voltage===null||stringCurrent===null?null:cell.voltage*stringCurrent),leftColor:'#d35c52',rightColor:'#3289cb'};
		return{leftName:'SOC (%)',rightName:'SOH (%)',left:cells.map(cell=>cell.soc),right:cells.map(cell=>cell.soh),leftColor:'#20a1b2',rightColor:'#825bb1'};
	});

	function render(){
		if(!chartElement)return;
		if(!chart){chart=echarts.init(chartElement,undefined,{renderer:'canvas'});observer=new ResizeObserver(()=>chart?.resize());observer.observe(chartElement)}
		const current=definition;
		const interval=Math.max(0,Math.ceil(cells.length/10)-1);
		const fontFamily = getComputedStyle(chartElement).fontFamily;
		chart.setOption({
			animationDuration:260,
			textStyle: { fontFamily },
			grid:{left:54,right:56,top:46,bottom:36},
			tooltip:{trigger:'axis',backgroundColor:'rgba(31,47,73,.94)',borderWidth:0,textStyle:{color:'#fff',fontFamily,fontSize:13},padding:[9,11]},
			legend:{top:8,right:8,icon:'circle',itemWidth:9,itemHeight:9,itemGap:15,textStyle:{color:'#455872',fontSize:13}},
			xAxis:{type:'category',data:cells.map(cell=>cell.id),axisTick:{show:false},axisLine:{lineStyle:{color:'#dce3ed'}},axisLabel:{color:'#52637a',fontSize:13,interval},boundaryGap:true},
			yAxis:[
				{type:'value',scale:mode==='soc',boundaryGap:[mode==='soc'?'8%':'0%','8%'],axisLabel:{color:'#52637a',fontSize:13},splitLine:{lineStyle:{color:'#edf1f5'}},axisLine:{show:false}},
				{type:'value',scale:true,boundaryGap:['8%','8%'],axisLabel:{color:'#735f43',fontSize:13},splitLine:{show:false},axisLine:{show:false}}
			],
			series:[
				{name:current.leftName,type:'bar',yAxisIndex:0,data:current.left,barMaxWidth:8,barMinHeight:3,itemStyle:{color:current.leftColor}},
				{name:current.rightName,type:'line',yAxisIndex:1,data:current.right,symbol:'diamond',symbolSize:4,showAllSymbol:true,clip:false,connectNulls:false,lineStyle:{color:current.rightColor,width:1.5},itemStyle:{color:current.rightColor}}
			]
		},{notMerge:true});
	}

	$effect(()=>{definition;cells;render()});
	onDestroy(()=>{observer?.disconnect();chart?.dispose()});
</script>

<div bind:this={chartElement} class="chart" aria-label="Live cell measurement chart"></div>

<style>.chart{width:100%;height:230px}</style>
