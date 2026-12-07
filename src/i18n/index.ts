import es from './es.json';

export const brand = { name: 'A Nuestro Modo' };
export const locale = 'es' as const;
export type Locale = typeof locale;
export type Messages = typeof es;

export function interfaceFor(_locale: Locale = locale) {
  return { t: es, lang: locale };
}
