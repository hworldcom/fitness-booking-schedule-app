import assert from "node:assert/strict";
import test from "node:test";
import {
  coachDirectoryDisciplines,
  filterCoachDirectoryDisciplines,
  normalizeCoachDirectoryFilters,
} from "@/domain/coaches";
import { directoryEntry } from "./fixtures/coach-directory";

test("multi-category matching is a union without duplicate coaches or input mutation", () => {
  const rows = [
    directoryEntry(1, "Boxer", { disciplines: ["Boxing"] }),
    directoryEntry(2, "Fitness", { disciplines: ["Fitness"] }),
    directoryEntry(3, "Both", { disciplines: ["Boxing", "Fitness"] }),
    directoryEntry(4, "Other", { disciplines: ["Wellness"] }),
  ];
  const filters = {
    ...normalizeCoachDirectoryFilters({}),
    disciplines: ["Boxing", "Fitness"] as const,
  };
  assert.equal(filters.discipline, null);
  assert.deepEqual(coachDirectoryDisciplines(filters), ["Boxing", "Fitness"]);
  assert.deepEqual(
    filterCoachDirectoryDisciplines(rows, filters).map(
      (row) => row.coach.displayName,
    ),
    ["Boxer", "Fitness", "Both"],
  );
  assert.equal(
    filterCoachDirectoryDisciplines(rows, normalizeCoachDirectoryFilters({}))
      .length,
    4,
  );
  assert.equal(
    filterCoachDirectoryDisciplines(
      rows,
      normalizeCoachDirectoryFilters({ discipline: "Wrestling" }),
    ).length,
    0,
  );
  assert.equal(rows.length, 4);
});
