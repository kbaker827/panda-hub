import { useEffect, useState } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import type { HistorySeries } from '@panda-hub/core';
import type { DeviceSource } from '../data/source';
import { fonts, space, type Theme } from '../theme';
import { useThemedStyles } from '../ThemeContext';
import { Button, Card, SectionLabel } from './ui';
import { exportTextFile } from './exportFile';

const REFRESH_MS = 60_000;
/** Bars per chart; a day of one-a-minute points is averaged down to this. */
const BARS = 72;

/** Average the points into at most `count` buckets, oldest first. */
export function bucket(points: HistorySeries['points'], count: number): readonly number[] {
  if (points.length <= count) return points.map(([, value]) => value);
  const size = points.length / count;
  return Array.from({ length: count }, (_, index) => {
    const slice = points.slice(Math.floor(index * size), Math.floor((index + 1) * size));
    return slice.reduce((sum, [, value]) => sum + value, 0) / Math.max(1, slice.length);
  });
}

/** The readings as CSV, one row per reading: time (ISO, UTC), metric, unit, value. */
export function historyCsv(history: readonly HistorySeries[]): string {
  const escape = (text: string) => (/[",\n]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text);
  const rows = history.flatMap((series) => series.points.map(([at, value]) => [new Date(at).toISOString(), escape(series.label), escape(series.unit), String(value)].join(',')));
  return ['time,metric,unit,value', ...rows].join('\n') + '\n';
}

function fileName(deviceName: string): string {
  const safe = deviceName.replace(/[^a-z0-9]+/gi, '-').replace(/^-|-$/g, '').toLowerCase() || 'device';
  return `panda-hub-${safe}-${new Date().toISOString().slice(0, 10)}.csv`;
}

function format(value: number, unit: string): string {
  const digits = Math.abs(value) >= 100 ? 0 : 1;
  return `${value.toFixed(digits)}${unit ? ` ${unit}` : ''}`;
}

function hoursCovered(points: HistorySeries['points']): string {
  const first = points[0];
  const last = points[points.length - 1];
  if (!first || !last) return '';
  const minutes = Math.round((last[0] - first[0]) / 60_000);
  return minutes < 90 ? `last ${Math.max(1, minutes)} min` : `last ${Math.round(minutes / 60)} h`;
}

function Chart({ series, color }: { series: HistorySeries; color: string }) {
  const styles = useThemedStyles(createStyles);
  const values = bucket(series.points, BARS);
  const latest = series.points[series.points.length - 1]?.[1] ?? null;
  const min = Math.min(...values);
  const max = Math.max(...values);
  const span = max - min || 1;
  return (
    <View style={styles.chart}>
      <View style={styles.chartHead}>
        <Text style={styles.metric}>{series.label}</Text>
        <Text style={styles.latest}>{latest === null ? '--' : format(latest, series.unit)}</Text>
      </View>
      <View
        style={styles.bars}
        accessibilityRole="image"
        accessibilityLabel={`${series.label} over the ${hoursCovered(series.points)}: from ${format(min, series.unit)} to ${format(max, series.unit)}`}
      >
        {values.map((value, index) => (
          // Bars start at 15% so the lowest reading is still visible.
          <View key={index} style={[styles.bar, { height: `${15 + ((value - min) / span) * 85}%`, backgroundColor: color }]} />
        ))}
      </View>
      <Text style={styles.range}>
        {hoursCovered(series.points)} · low {format(min, series.unit)} · high {format(max, series.unit)}
      </Text>
    </View>
  );
}

/** Charts of the last day of readings. Hidden until there are at least two points to draw. */
export function HistoryCard({ source, deviceId, deviceName, color }: { source: DeviceSource; deviceId: string; deviceName: string; color: string }) {
  const styles = useThemedStyles(createStyles);
  const [history, setHistory] = useState<readonly HistorySeries[]>([]);
  const [exportStatus, setExportStatus] = useState<string | null>(null);

  useEffect(() => {
    const load = source.history;
    if (!load) return undefined;
    let live = true;
    const refresh = () => {
      load
        .call(source, deviceId)
        .then((next) => {
          if (live) setHistory(next);
        })
        .catch(() => undefined); // A chart that can't refresh keeps its last picture.
    };
    refresh();
    const timer = setInterval(refresh, REFRESH_MS);
    return () => {
      live = false;
      clearInterval(timer);
    };
  }, [source, deviceId]);

  const drawable = history.filter((series) => series.points.length >= 2);
  if (drawable.length === 0) return null;
  return (
    <Card>
      <SectionLabel>History</SectionLabel>
      {drawable.map((series) => (
        <Chart key={series.metric} series={series} color={color} />
      ))}
      <Text style={styles.range}>One reading a minute while Panda Hub is running, kept for 24 hours.</Text>
      <Button
        label="Export as CSV"
        onPress={() => {
          setExportStatus(null);
          exportTextFile(fileName(deviceName), historyCsv(history), 'text/csv').then(
            (saved) => setExportStatus(saved ? 'Exported.' : null),
            (error: unknown) => setExportStatus(error instanceof Error ? error.message : "Couldn't export"),
          );
        }}
      />
      {exportStatus ? <Text style={styles.range}>{exportStatus}</Text> : null}
    </Card>
  );
}

const createStyles = ({ colors }: Theme) =>
  StyleSheet.create({
    chart: { gap: space.xs },
    chartHead: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'baseline' },
    metric: { fontFamily: fonts.body, fontSize: 14, fontWeight: '600', color: colors.ink },
    latest: { fontFamily: fonts.body, fontSize: 14, fontVariant: ['tabular-nums'], color: colors.ink },
    bars: { flexDirection: 'row', alignItems: 'flex-end', height: 64, gap: 1, borderBottomWidth: 1, borderBottomColor: colors.rule },
    bar: { flex: 1, borderTopLeftRadius: 2, borderTopRightRadius: 2, opacity: 0.85 },
    range: { fontFamily: fonts.body, fontSize: 12, color: colors.inkSoft },
  });
