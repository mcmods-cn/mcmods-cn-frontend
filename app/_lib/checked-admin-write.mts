// Coordinate reads followed by a full replacement across tabs on this origin.
export async function withAdminWriteLock<T>(key: string, operation: () => Promise<T>) {
  if (typeof navigator !== "undefined" && navigator.locks?.request) {
    return navigator.locks.request(`mcmods-admin-write:${key}`, operation);
  }
  return operation();
}
