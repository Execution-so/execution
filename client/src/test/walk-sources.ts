import { readdirSync, statSync } from "node:fs";
import { join } from "node:path";

/** Every non-test .ts/.tsx file under `dir`, skipping `test` folders. Shared by the source guards. */
export function walkSources(dir: string, out: string[] = []): string[] {
  for (const name of readdirSync(dir)) {
    const p = join(dir, name);
    if (statSync(p).isDirectory()) { if (name !== "test") walkSources(p, out); }
    else if (/\.tsx?$/.test(name) && !/\.test\.tsx?$/.test(name)) out.push(p);
  }
  return out;
}
