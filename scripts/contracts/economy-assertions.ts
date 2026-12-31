export type Assert<T extends true> = T
export type Equal<A, B> = (<T>() => T extends A ? 1 : 2) extends (<T>() => T extends B ? 1 : 2) ? true : false
export type HasAny<T> = 0 extends (1 & T) ? true
  : T extends readonly (infer E)[] ? HasAny<E>
  : T extends object ? { [K in keyof T]-?: HasAny<T[K]> }[keyof T] : false
export type Checked<T> = true extends HasAny<T> ? false : true
