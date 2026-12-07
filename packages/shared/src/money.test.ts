import { describe, expect, it } from "vitest";
import { formatBdtFromPaisa, paisaSchema, takaToPaisa } from "./money";

describe("money helpers (integer paisa)", () => {
  it("converts taka to integer paisa without float drift", () => {
    expect(takaToPaisa(19.99)).toBe(1999);
    expect(takaToPaisa(0)).toBe(0);
    expect(takaToPaisa(1500)).toBe(150000);
  });

  it("rejects negative or non-integer paisa values", () => {
    expect(() => paisaSchema.parse(-1)).toThrow();
    expect(() => paisaSchema.parse(12.5)).toThrow();
    expect(() => takaToPaisa(-5)).toThrow(RangeError);
  });

  it("formats integer paisa into BDT display strings", () => {
    expect(formatBdtFromPaisa(0)).toBe("৳0");
    expect(formatBdtFromPaisa(125000)).toBe("৳1,250");
    expect(formatBdtFromPaisa(125050)).toBe("৳1,250.50");
  });
});
