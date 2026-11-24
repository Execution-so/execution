import { describe, it, expect } from "vitest";
import { stripFence } from "./strip-fence";

describe("stripFence", () => {
  it("strips fenced, passes clean, tolerates CRLF", () => {
    expect(stripFence('```json\n{"a":1}\n```')).toBe('{"a":1}');
    expect(stripFence('{"a":1}')).toBe('{"a":1}');
    expect(stripFence('```JSON\r\n{"a":1}\r\n```')).toBe('{"a":1}');
    expect(stripFence('```Json\n{"a":1}\n```')).toBe('{"a":1}'); // mixed-case tag
  });
});
