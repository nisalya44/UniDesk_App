export type BackupRecord = { id: string; blob: Blob };
export type ModuleRef = { id: string; code: string };
export function createBackup(state: Record<string, unknown>, records: BackupRecord[], options?: { sections?: string[] | null; moduleRefs?: ModuleRef[] }): Promise<Blob>;
export function validateState(state: unknown, sections?: string[] | null): void;
export function readBackup(buffer: ArrayBuffer): Promise<{ state: Record<string, unknown>; records: BackupRecord[]; sections: string[] | null; moduleRefs: ModuleRef[] }>;
