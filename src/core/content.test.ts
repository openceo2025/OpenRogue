import { describe, expect, it } from "vitest";
import invalidReferencePack from "./fixtures/invalid-reference-pack.json";
import invalidSchemaPack from "./fixtures/invalid-schema-pack.json";
import validPack from "./fixtures/valid-pack.json";
import { ContentCatalog } from "./content";
import { ContentValidationError } from "./contentSchema";

describe("content-pack v1", () => {
  it("loads a schema-valid and semantically valid pack", () => {
    const catalog = new ContentCatalog(validPack, "valid fixture");

    expect(catalog.pack.entryScenarioId).toBe("first-test");
    expect(catalog.scenarios.get("first-test")?.playerDefinitionId).toBe("adventurer");
    expect(catalog.tilesBySymbol.get("G")?.id).toBe("goal");
  });

  it("reports all schema failures with paths and repair suggestions", () => {
    expect.assertions(4);
    try {
      new ContentCatalog(invalidSchemaPack, "invalid schema fixture");
    } catch (error) {
      expect(error).toBeInstanceOf(ContentValidationError);
      const validationError = error as ContentValidationError;
      expect(validationError.issues.some((issue) => issue.path === "/entryScenarioId")).toBe(true);
      expect(validationError.issues.some((issue) => issue.path === "/engineVersion")).toBe(true);
      expect(validationError.issues.every((issue) => issue.suggestion.length > 0)).toBe(true);
    }
  });

  it("collects reference, stat, entry, and reachability failures before rejecting a pack", () => {
    expect.assertions(5);
    try {
      new ContentCatalog(invalidReferencePack, "invalid reference fixture");
    } catch (error) {
      expect(error).toBeInstanceOf(ContentValidationError);
      const validationError = error as ContentValidationError;
      expect(validationError.issues.some((issue) => issue.path === "/entryScenarioId")).toBe(true);
      expect(validationError.issues.some((issue) => issue.message.includes("ghost"))).toBe(true);
      expect(validationError.issues.some((issue) => issue.message.includes("exceeds max HP"))).toBe(true);
      expect(validationError.issues.some((issue) => issue.message.includes("not reachable"))).toBe(true);
    }
  });
});
