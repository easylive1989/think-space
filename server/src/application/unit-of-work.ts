/** runs a use case's writes as one unit: all of them happen, or (when work throws) none */
export interface UnitOfWork {
  run<T>(work: () => T): T;
}
