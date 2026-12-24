/** the only shape a file id has (16 random bytes, base64url); anything else never reaches the filesystem */
export const isFileId = (id: unknown): id is string => typeof id === "string" && /^[A-Za-z0-9_-]{22}$/.test(id);
