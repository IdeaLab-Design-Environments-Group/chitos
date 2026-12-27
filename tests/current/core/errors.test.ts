import { describe, expect, it } from "vitest";
import { AppError, toAppError } from "../../../src/core/errors.js";

describe("core/errors", () => {
  it("preserves existing AppErrors", () => {
    const err = new AppError("parse", "bad input", { line: 1 });
    expect(toAppError(err, "io")).toBe(err);
  });

  it("wraps plain errors and prefixes their messages when asked", () => {
    const err = toAppError(new Error("boom"), "pipeline", "Failed");
    expect(err).toBeInstanceOf(AppError);
    expect(err.domain).toBe("pipeline");
    expect(err.message).toBe("Failed: boom");
  });
});
