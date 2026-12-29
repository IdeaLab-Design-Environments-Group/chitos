import { describe, expect, it } from "vitest";
import { AppError, toAppError } from "../../src/base/errors.js";

describe("base/errors", () => {
  it("preserves existing AppErrors", () => {
    const err = new AppError("parse", "bad input", { line: 1 });
    expect(toAppError(err, "io")).toBe(err);
  });

  it("wraps plain errors", () => {
    const err = toAppError(new Error("boom"), "pipeline");
    expect(err).toBeInstanceOf(AppError);
    expect(err.domain).toBe("pipeline");
    expect(err.message).toBe("boom");
  });
});
