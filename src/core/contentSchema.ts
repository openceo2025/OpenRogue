import Ajv2020, { type ErrorObject } from "ajv/dist/2020.js";
import contentPackV1Schema from "../../schemas/content-pack-v1.schema.json";
import type { ContentPack } from "./types";

export const CONTENT_PACK_SCHEMA_VERSION = 1;
export const SUPPORTED_ENGINE_VERSION = "0.1.0";

export interface ContentValidationIssue {
  path: string;
  message: string;
  value?: unknown;
  suggestion: string;
}

export class ContentValidationError extends Error {
  readonly issues: ContentValidationIssue[];

  constructor(readonly source: string, issues: ContentValidationIssue[]) {
    super(formatValidationMessage(source, issues));
    this.name = "ContentValidationError";
    this.issues = issues;
  }
}

const ajv = new Ajv2020({ allErrors: true, strict: true });
const validateV1 = ajv.compile(contentPackV1Schema);

export function validateContentPackDocument(document: unknown, source = "content pack"): ContentPack {
  if (!validateV1(document)) {
    throw new ContentValidationError(
      source,
      (validateV1.errors ?? []).map((error) => issueFromSchemaError(error, document)),
    );
  }
  return document as unknown as ContentPack;
}

function issueFromSchemaError(error: ErrorObject, document: unknown): ContentValidationIssue {
  const path = schemaErrorPath(error);
  return {
    path,
    message: error.message ?? `Failed the ${error.keyword} validation rule.`,
    value: valueAtJsonPointer(document, path),
    suggestion: schemaErrorSuggestion(error),
  };
}

function schemaErrorPath(error: ErrorObject): string {
  if (error.keyword === "required") {
    const missingProperty = String((error.params as { missingProperty: string }).missingProperty);
    return `${error.instancePath}/${escapeJsonPointer(missingProperty)}` || "/";
  }
  if (error.keyword === "additionalProperties") {
    const property = String((error.params as { additionalProperty: string }).additionalProperty);
    return `${error.instancePath}/${escapeJsonPointer(property)}` || "/";
  }
  if (error.keyword === "propertyNames") {
    const property = String((error.params as { propertyName: string }).propertyName);
    return `${error.instancePath}/${escapeJsonPointer(property)}` || "/";
  }
  return error.instancePath || "/";
}

function schemaErrorSuggestion(error: ErrorObject): string {
  if (error.keyword === "required") {
    return `Add the required field "${String((error.params as { missingProperty: string }).missingProperty)}".`;
  }
  if (error.keyword === "additionalProperties") {
    return `Remove or rename the unsupported field "${String((error.params as { additionalProperty: string }).additionalProperty)}".`;
  }
  if (error.keyword === "enum") {
    return `Use one of: ${(error.params as { allowedValues: unknown[] }).allowedValues.map(String).join(", ")}.`;
  }
  if (error.keyword === "const") {
    return `Use the supported value ${JSON.stringify((error.params as { allowedValue: unknown }).allowedValue)}.`;
  }
  if (error.keyword === "pattern") {
    return "Use a lowercase stable ID or a version in the documented format.";
  }
  if (error.keyword === "type") {
    return `Change this value to ${String((error.params as { type: string }).type)}.`;
  }
  if (error.keyword === "minItems" || error.keyword === "minLength" || error.keyword === "minimum") {
    return "Provide a non-empty value that meets the documented minimum.";
  }
  if (error.keyword === "maxLength" || error.keyword === "maximum") {
    return "Shorten or reduce this value to the documented maximum.";
  }
  return "Correct this value to match content-pack v1 schema.";
}

function valueAtJsonPointer(document: unknown, pointer: string): unknown {
  if (pointer === "/") return document;
  let current = document;
  for (const part of pointer.slice(1).split("/")) {
    if (current === null || typeof current !== "object") return undefined;
    const key = part.replace(/~1/g, "/").replace(/~0/g, "~");
    current = (current as Record<string, unknown>)[key];
  }
  return current;
}

function escapeJsonPointer(value: string): string {
  return value.replace(/~/g, "~0").replace(/\//g, "~1");
}

function formatValidationMessage(source: string, issues: ContentValidationIssue[]): string {
  const details = issues
    .map((issue) => {
      const value = issue.value === undefined ? "" : ` Received ${formatValue(issue.value)}.`;
      return `- ${issue.path}: ${issue.message}${value} ${issue.suggestion}`;
    })
    .join("\n");
  return `${source} is not a valid Open Rogue content pack:\n${details}`;
}

function formatValue(value: unknown): string {
  const serialized = JSON.stringify(value);
  if (serialized === undefined) return String(value);
  return serialized.length > 160 ? `${serialized.slice(0, 157)}...` : serialized;
}
