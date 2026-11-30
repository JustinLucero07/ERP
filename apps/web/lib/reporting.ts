'use client';
import { useQuery } from '@tanstack/react-query';
import { get } from './api';

export type ColumnType = 'text' | 'number' | 'money' | 'date' | 'boolean';
export interface DatasetField { key: string; label: string; type: ColumnType; aggregate?: 'sum' | 'avg' | 'min' | 'max' }
export interface Dataset { code: string; label: string; description?: string; module: string; fields: DatasetField[]; dateField?: string }
export interface Filter { field: string; op: string; value?: string | string[] | null; value2?: string | null }
export interface Definition { dataset: string; columns: string[]; filters: Filter[]; groupBy: Array<{ field: string; bucket?: string }>; measures: Array<{ field: string; fn: string }>;
  sort?: Array<{ key: string; dir: 'asc' | 'desc' }>; limit?: number }
export interface SavedReport { id: string; name: string; description: string | null; dataset: string; definition: Definition; chart: 'none' | 'bar' | 'line'; shared: boolean; ownerId: string;
  ownerName?: string; mine?: boolean; updatedAt: string }
export interface RunResult { dataset: { code: string; label: string }; columns: Array<{ key: string; label: string; type: ColumnType }>; rows: Array<Record<string, unknown>>;
  totals: Record<string, string> | null; truncated: boolean }
export const useDatasets = () => useQuery({ queryKey: ['datasets'], staleTime: 300_000, queryFn: () => get<Dataset[]>('/reporting/datasets') });

export const OPS: Record<ColumnType, Array<[string, string]>> = {
  text: [['contains', 'contiene'], ['eq', 'es igual a'], ['ne', 'es distinto de'], ['in', 'es uno de'], ['empty', 'está vacío'], ['not_empty', 'tiene valor']],
  number: [['gte', '≥'], ['lte', '≤'], ['gt', '>'], ['lt', '<'], ['eq', '='], ['between', 'entre']],
  money: [['gte', '≥'], ['lte', '≤'], ['gt', '>'], ['lt', '<'], ['eq', '='], ['between', 'entre']],
  date: [['period', 'en el período'], ['between', 'entre'], ['gte', 'desde'], ['lte', 'hasta']],
  boolean: [['eq', 'es']],
};
export const PERIODS: Array<[string, string]> = [['today', 'Hoy'], ['this_week', 'Esta semana'], ['this_month', 'Este mes'], ['last_month', 'Mes pasado'],
  ['this_quarter', 'Este trimestre'], ['this_year', 'Este año'], ['last_year', 'Año pasado'], ['last_7_days', 'Últimos 7 días'], ['last_30_days', 'Últimos 30 días']];
export const FNS: Array<[string, string]> = [['sum', 'Suma'], ['avg', 'Promedio'], ['min', 'Mínimo'], ['max', 'Máximo']];
export const BUCKETS: Array<[string, string]> = [['', 'Fecha exacta'], ['month', 'Por mes'], ['quarter', 'Por trimestre'], ['year', 'Por año'], ['day', 'Por día']];
