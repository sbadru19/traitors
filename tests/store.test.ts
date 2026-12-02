import { describe, expect, it } from "vitest";
import { flatHashToRecord } from "@/lib/store";

describe("Upstash hash parsing", () => {
  it("turns the flat HGETALL list into a map, which is what join and every vote lookup read", () => {
    expect(flatHashToRecord(["K7QMX", "p1", "B4F9B", "p2"])).toEqual({ K7QMX: "p1", B4F9B: "p2" });
    expect(flatHashToRecord([])).toEqual({});
    expect(flatHashToRecord(null)).toEqual({});
    expect(flatHashToRecord({ a: 1 })).toEqual({ a: "1" });
  });
});

describe("MemoryStore lists", () => {
  it("trims like LTRIM and pops like RPOP", async () => {
    const { MemoryStore } = await import("@/lib/store");
    const m = new MemoryStore();
    for (const x of ["a", "b", "c", "d"]) await m.rpush("l", x);
    await m.ltrim("l", -3, -1);
    expect(await m.lrange("l")).toEqual(["b", "c", "d"]);
    expect(await m.rpop("l")).toBe("d");
    expect(await m.rpop("l")).toBe("c");
    expect(await m.rpop("l")).toBe("b");
    expect(await m.rpop("l")).toBeNull();
    await m.ltrim("missing", 0, -1);
    expect(await m.lrange("missing")).toEqual([]);
  });
});
