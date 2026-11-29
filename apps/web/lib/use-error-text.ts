'use client';
import { useTranslations } from 'next-intl';
import { useCallback } from 'react';
import type { ApiError } from './api';

/** Human message for an API error: translated by code when we have a text for it, else the server's message. Stable identity. */
export function useErrorText() {
  const t = useTranslations('errors');
  return useCallback((e: ApiError) => (t.has(e.code) ? t(e.code) : e.message), [t]);
}
