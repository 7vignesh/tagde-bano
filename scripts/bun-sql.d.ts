// Minimal types for the Bun built-ins used by scripts/db-test.ts, so the
// project typechecks without adding @types/bun.
/* eslint-disable @typescript-eslint/no-explicit-any */
declare module "bun" {
  type Tagged = (strings: TemplateStringsArray, ...values: unknown[]) => Promise<any[]>;
  export interface SQL extends Tagged {
    unsafe(query: string): Promise<unknown>;
    reserve(): Promise<ReservedSQL>;
    close(): Promise<void>;
  }
  export interface ReservedSQL extends SQL {
    release(): void;
  }
  export const SQL: new (url: string) => SQL;
}

declare const Bun: { sleep(ms: number): Promise<void> };
