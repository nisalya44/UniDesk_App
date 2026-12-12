export type BackupRecord = { id: string; blob: Blob };
export function createBackup(state: Record<string, unknown>, records: BackupRecord[]): Promise<Blob>;
export function readBackup(buffer: ArrayBuffer): Promise<{ state: Record<string, unknown>; records: BackupRecord[] }>;