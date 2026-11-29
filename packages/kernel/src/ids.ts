import { v7 as uuidv7, validate } from 'uuid';

/** Time-ordered UUID (v7): good index locality and safe to generate before insert (needed for events). */
export const newId = (): string => uuidv7();
export const isUuid = (value: unknown): value is string => typeof value === 'string' && validate(value);
