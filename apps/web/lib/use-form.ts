'use client';
import { useState } from 'react';
import { ApiError } from './api';

/** Small controlled-form helper: values, server-side field errors and a general error message. */
export function useForm<T extends Record<string, unknown>>(initial: T) {
  const [values, setValues] = useState<T>(initial);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [formError, setFormError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  const set = <K extends keyof T>(key: K, value: T[K]) => {
    setValues((v) => ({ ...v, [key]: value }));
    setErrors((e) => {
      const { [key as string]: _, ...rest } = e;
      return rest;
    });
  };

  async function submit(action: (v: T) => Promise<unknown>, translateError: (e: ApiError) => string) {
    setSubmitting(true);
    setFormError(null);
    setErrors({});
    try {
      return await action(values);
    } catch (e) {
      if (e instanceof ApiError) {
        const fe = e.fieldErrors;
        setErrors(fe);
        if (!Object.keys(fe).length || e.code !== 'VALIDATION') setFormError(translateError(e));
      } else setFormError('Ocurrió un error inesperado.');
      return undefined;
    } finally {
      setSubmitting(false);
    }
  }

  return { values, set, setValues, errors, formError, setFormError, submitting, submit };
}
