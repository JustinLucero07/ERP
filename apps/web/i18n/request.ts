import { getRequestConfig } from 'next-intl/server';

// Single locale for now (es). Adding a language = add messages/<locale>.json and resolve the locale here
// (user preference from /me or Accept-Language).
export default getRequestConfig(async () => ({
  locale: 'es',
  timeZone: 'America/Guayaquil',
  messages: (await import('../messages/es.json')).default,
}));
