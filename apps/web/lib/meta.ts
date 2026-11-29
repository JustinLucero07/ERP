'use client';
import { useQuery } from '@tanstack/react-query';
import { get } from './api';

export interface BaseField { key: string; label: string; type: string; options?: Array<{ value: string; label: string }> }
export interface CustomFieldDef {
  id: string; entity: string; key: string; label: Record<string, string>; type: string; required: boolean; defaultValue: unknown;
  options: Array<{ value: string; label: string }>; validation: Record<string, unknown>; relationEntity: string | null;
  groupName: string | null; sortOrder: number; visibleInList: boolean; filterable: boolean; isActive: boolean; version: number;
}
export interface EntityMeta {
  entity: string; label: string; module: string; fields: BaseField[]; customFields: CustomFieldDef[];
  workflow: { id: string; name: string } | null; effects: string[]; canWrite: boolean;
}

export const useEntityMeta = (entity: string) =>
  useQuery({ queryKey: ['meta', entity], queryFn: () => get<EntityMeta>(`/meta/entities/${entity}`), staleTime: 60_000 });

/** Every field usable in conditions: base fields plus `custom.<key>` fields. */
export function conditionFields(meta: EntityMeta | undefined, extra: BaseField[] = []): BaseField[] {
  if (!meta) return extra;
  return [
    ...meta.fields,
    ...meta.customFields.map((f) => ({ key: `custom.${f.key}`, label: f.label.es ?? f.key, type: f.type === 'long_text' ? 'text' : f.type, options: f.options })),
    ...extra,
  ];
}

interface DeclaredEntity { code: string; label: string; module: string; customFields?: boolean; workflow?: boolean }

/** Entities of the enabled modules that accept custom fields / workflows (declared in their manifests). */
export const useCustomizableEntities = () =>
  useQuery({
    queryKey: ['meta-entities'],
    queryFn: async () => (await get<DeclaredEntity[]>('/meta/entities')).filter((e) => e.customFields || e.workflow),
    staleTime: 300_000,
  });
