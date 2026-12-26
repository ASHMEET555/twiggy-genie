import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

function fileHash(path: string): string {
  return createHash("sha256").update(readFileSync(path)).digest("hex");
}

describe("catalogue profiler", () => {
  it("reproduces 120/3000/40, checksums, and CSV parity", () => {
    const trackedReports = [
      join(process.cwd(), "reports", "data-profile.json"),
      join(process.cwd(), "reports", "data-profile.md"),
      join(process.cwd(), "reports", "seed-manifest.json"),
    ];
    const before = trackedReports.map((path) => fileHash(path));
    const reportDir = mkdtempSync(join(tmpdir(), "twiggy-profile-"));

    try {
      const result = spawnSync(
        process.execPath,
        ["--import", "tsx", "scripts/profile-data.ts"],
        {
          cwd: process.cwd(),
          encoding: "utf8",
          env: { ...process.env, PROFILE_REPORT_DIR: reportDir },
          shell: false,
        },
      );
      expect(result.status).toBe(0);
      const report = JSON.parse(
        readFileSync(join(reportDir, "data-profile.json"), "utf8"),
      ) as {
        ok: boolean;
        counts: { restaurants: number; dishes: number; intents: number };
        csv_parity: { mismatches: number };
        distributions: { spice_level: Record<string, number> };
        unsafe_description_ids: string[];
        feasibility: {
          chicken_biryani_open_exact_name: Record<string, number>;
        };
      };
      expect(report.ok).toBe(true);
      expect(report.counts).toMatchObject({
        restaurants: 120,
        dishes: 3000,
        intents: 40,
      });
      expect(report.csv_parity.mismatches).toBe(0);
      expect(report.distributions.spice_level["0"]).toBe(430);
      expect(report.unsafe_description_ids).toEqual([
        "R007",
        "R023",
        "R041",
        "R058",
        "R077",
        "R096",
        "R111",
        "R118",
      ]);
      expect(report.feasibility.chicken_biryani_open_exact_name).toEqual({
        Bengaluru: 0,
        Mumbai: 23,
        Delhi: 0,
        Hyderabad: 20,
        Chennai: 26,
        Pune: 0,
      });
      expect(trackedReports.map((path) => fileHash(path))).toEqual(before);
    } finally {
      rmSync(reportDir, { recursive: true, force: true });
    }
  });
});
