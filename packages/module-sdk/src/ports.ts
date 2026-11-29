/**
 * A port is an interface declared by one package and implemented by another (typically a localization).
 * The token carries the TS type so lookups are type-safe.
 */
export interface PortToken<T> {
  readonly name: string;
  /** phantom field, never set at runtime */
  readonly __type?: T;
}

export const definePort = <T>(name: string): PortToken<T> => ({ name });
