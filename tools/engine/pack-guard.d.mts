// Types for pack-guard.mjs (imported by the installer's TypeScript).
export declare const NEVER_PACK: [RegExp, string][];
export declare function neverPacked(name: string): string | null;
export declare function packable<T extends { name: string }>(targets: T[]): T[];
export declare function assertPackable(names: readonly string[], where: string): void;
