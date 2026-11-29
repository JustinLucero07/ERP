'use client';
import { useTranslations } from 'next-intl';
import { Field, Select } from '@/components/ui/field';
import { useCustomizableEntities } from '@/lib/meta';

export function EntityPicker({ value, onChange }: { value: string; onChange(v: string): void }) {
  const t = useTranslations('entity');
  const q = useCustomizableEntities();
  return (
    <Field label="Tipo de registro" className="w-64">
      {(p) => (
        <Select {...p} value={value} onChange={(e) => onChange(e.target.value)}>
          {(q.data ?? [{ code: 'core.party', label: '' }]).map((e) => <option key={e.code} value={e.code}>{t.has(e.code.replace('.', '_')) ? t(e.code.replace('.', '_')) : e.code}</option>)}
        </Select>
      )}
    </Field>
  );
}
