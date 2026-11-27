<script lang="ts">
    import { onDestroy } from 'svelte';
    import * as echarts from 'echarts';
    import {
        historyTime,
        type MEASUREMENT_FIELDS,
        type MeasurementAggregateRow,
        type MeasurementRecord
    } from '$lib/services/bms-monitoring-history';

    let { records, metric, rows = [], period = 'sample', aggregation = 'average' }: {
        records: MeasurementRecord[];
        metric: typeof MEASUREMENT_FIELDS[number];
        rows?: MeasurementAggregateRow[];
        period?: 'sample' | 'month' | 'year';
        aggregation?: 'average' | 'max';
    } = $props();

    type ChartPoint = { time: number; value: number | null; count: number | null };

    let chartElement = $state<HTMLDivElement | null>(null);
    let chart: echarts.ECharts | null = null;
    let observer: ResizeObserver | null = null;
    const axisTime = new Intl.DateTimeFormat(undefined, {
        timeZone: 'Asia/Ho_Chi_Minh', month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit',
        hour12: false
    });
    let series = $derived.by(() => {
        const points = period === 'sample'
            ? records.map((record) => ({ stringKey: record.stringKey, time: Date.parse(record.measuredAt),
                value: record[metric.key], count: null }))
            : rows.map((row) => ({ stringKey: row.stringKey, time: Date.parse(row.periodStart),
                value: row.values[metric.key], count: row.counts[metric.key] }));
        const grouped = new Map<string, ChartPoint[]>();
        for (const point of points.sort((left, right) => left.time - right.time)) {
            if (!Number.isFinite(point.time)) continue;
            let values = grouped.get(point.stringKey);
            if (!values) {
                values = [];
                grouped.set(point.stringKey, values);
            }
            values.push(point);
        }
        return [...grouped.entries()].map(([name, data]) => ({ name, data }));
    });
    let availableCount = $derived(series.reduce((count, item) =>
        count + item.data.filter((point) => point.value !== null).length, 0));

    function periodTime(time: number, selectedPeriod: typeof period) {
        if (selectedPeriod === 'sample') return historyTime(new Date(time).toISOString());
        return new Intl.DateTimeFormat(undefined, {
            timeZone: 'Asia/Ho_Chi_Minh', year: 'numeric',
            month: selectedPeriod === 'month' ? 'long' : undefined
        }).format(new Date(time));
    }

    function disposeChart() {
        observer?.disconnect();
        chart?.dispose();
        observer = null;
        chart = null;
    }

    $effect(() => {
        const currentSeries = series;
        const currentMetric = metric;
        const currentPeriod = period;
        const currentAggregation = aggregation;
        if (!chartElement || !availableCount) {
            disposeChart();
            return;
        }
        if (!chart) {
            chart = echarts.init(chartElement, undefined, { renderer: 'canvas' });
            observer = new ResizeObserver(() => chart?.resize());
            observer.observe(chartElement);
        }
        const fontFamily = getComputedStyle(chartElement).fontFamily;
        const periodTimes = currentPeriod === 'sample' ? undefined : [...new Set(
            currentSeries.flatMap((item) => item.data.map((point) => String(point.time)))
        )].sort((left, right) => Number(left) - Number(right));
        chart.setOption({
            animation: false,
            color: ['#2d69c7', '#208a82', '#ba7922', '#8763b4', '#cc5d57'],
            textStyle: { fontFamily, fontSize: 14 },
            grid: { left: 18, right: 22, top: 64, bottom: 96, containLabel: true },
            legend: {
                top: 12, left: 18, type: 'scroll', icon: 'circle', itemWidth: 10, itemHeight: 10,
                textStyle: { color: '#40516f', fontSize: 14 }
            },
            tooltip: {
                trigger: 'axis', confine: true, renderMode: 'richText',
                backgroundColor: '#fff', borderColor: '#dfe6f0',
                textStyle: { color: '#273853', fontFamily, fontSize: 14 },
                axisPointer: {
                    type: 'line',
                    label: { formatter: ({ value }: { value: string | number }) =>
                        periodTime(Number(value), currentPeriod) }
                },
                formatter: (params: echarts.TooltipComponentFormatterCallbackParams) => {
                    const entries = Array.isArray(params) ? params : [params];
                    const first = entries[0];
                    const firstPoint = first && currentSeries[first.seriesIndex ?? 0]?.data[first.dataIndex];
                    if (!firstPoint) return '';
                    const title = currentPeriod === 'sample' ? currentMetric.label
                        : `${currentAggregation === 'max' ? 'Maximum' : 'Average'} ${currentMetric.label.toLowerCase()}`;
                    const lines = entries.flatMap((entry) => {
                        const item = currentSeries[entry.seriesIndex ?? 0];
                        const point = item?.data[entry.dataIndex];
                        if (!point) return [];
                        const value = point.value === null ? '—'
                            : `${point.value.toFixed(currentMetric.digits)} ${currentMetric.unit}`;
                        const count = point.count === null ? '' : ` · ${point.count} samples`;
                        return [`${item.name}: ${value}${count}`];
                    });
                    return [periodTime(firstPoint.time, currentPeriod), title, ...lines].join('\n');
                }
            },
            xAxis: {
                type: currentPeriod === 'sample' ? 'time' : 'category',
                data: periodTimes,
                name: currentPeriod === 'sample' ? 'Time (UTC+07:00)'
                    : `${currentPeriod === 'month' ? 'Month' : 'Year'} (UTC+07:00)`,
                nameLocation: 'middle', nameGap: 54,
                nameTextStyle: { color: '#536078', fontSize: 14 },
                axisLine: { lineStyle: { color: '#d7dfeb' } }, axisTick: { show: false },
                axisLabel: {
                    color: '#536078', fontSize: 14, hideOverlap: true,
                    formatter: (value: string | number) => currentPeriod === 'sample'
                        ? axisTime.format(new Date(Number(value))).replace(', ', '\n')
                        : periodTime(Number(value), currentPeriod)
                },
                splitLine: { show: false }
            },
            yAxis: {
                type: 'value', name: currentMetric.unit, scale: true, nameGap: 20,
                nameTextStyle: { color: '#536078', fontSize: 14 },
                axisLabel: { color: '#536078', fontSize: 14 },
                splitLine: { lineStyle: { color: '#edf1f6' } }
            },
            dataZoom: [
                { type: 'inside', filterMode: 'none', zoomOnMouseWheel: 'ctrl' },
                {
                    type: 'slider', bottom: 12, height: 22, showDetail: false,
                    borderColor: '#d7dfeb', backgroundColor: '#f6f8fc',
                    fillerColor: 'rgba(45,105,199,.12)', handleStyle: { color: '#2d69c7' }
                }
            ],
            series: currentSeries.map((item) => ({
                name: item.name, type: 'line', data: item.data.map((point) => [
                    currentPeriod === 'sample' ? point.time : String(point.time), point.value
                ]),
                encode: { x: 0, y: 1, tooltip: [1] },
                connectNulls: false, smooth: false, symbol: 'circle', symbolSize: 6,
                showSymbol: true,
                lineStyle: { width: 2 }, emphasis: { focus: 'series' }
            }))
        }, { notMerge: true });
    });

    onDestroy(disposeChart);
</script>

<div class="history-chart">
    <div
        bind:this={chartElement}
        class="chart"
        hidden={!availableCount}
        role="img"
        aria-label={`${metric.label} history in ${metric.unit}, ${availableCount} ${period === 'sample' ? 'saved values' : `${aggregation === 'max' ? 'maximum' : 'average'} ${period} values`} across ${series.length} strings`}
    ></div>
    {#if !availableCount}
        <p class="empty">No saved {metric.label.toLowerCase()} values match these filters.</p>
    {/if}
</div>

<style>
    .history-chart { min-width: 0; font: inherit; }
    .chart { width: 100%; height: 380px; }
    .empty {
        display: grid;
        min-height: 320px;
        margin: 0;
        padding: 32px 20px;
        place-content: center;
        color: #718096;
        font-size: 14px;
        line-height: 1.5;
        text-align: center;
    }
</style>
