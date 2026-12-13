import { describe, expect, it } from "vitest";
import type { Supplier } from "./api";
import { findSupplier } from "./commands";
import { isChecked, keepPass, passFor, usedPass } from "./otp";
import { Bursts } from "./wakeword";

const vendor = (id: number, name: string): Supplier => ({ id, name, phone: "", upi_id: "", items: [], item_ids: [], owed: 0 });
const vendors = [vendor(1, "Agarwal Traders"), vendor(2, "Raju Kumar"), vendor(3, "Raju Sharma"), vendor(4, "Fresh Dairy")];

describe("finding the salesperson meant", () => {
  it("matches the same name, a first name only when it is unique, and a name inside another", () => {
    expect(findSupplier(vendors, "agarwal traders")?.id).toBe(1);
    expect(findSupplier(vendors, "Agarwal")?.id).toBe(1);
    expect(findSupplier(vendors, "Raju")).toBeUndefined(); // two Rajus: never guess
    expect(findSupplier(vendors, "Dairy")?.id).toBe(4);
    expect(findSupplier(vendors, "Agarwal", true)).toBeUndefined(); // exact only, for adding products
  });
});

describe("checked numbers", () => {
  it("keeps a pass for the number however it is written, and forgets it once used", () => {
    keepPass("+91 98765 43210", "abc");
    expect(passFor("9876543210")).toBe("abc");
    expect(isChecked("919876543210")).toBe(true);
    usedPass("9876543210");
    expect(isChecked("9876543210")).toBe(false);
  });
});

describe("the wake word listener", () => {
  it("does not stay stuck 'hearing speech' when the room gets louder for good", () => {
    const bursts: number[] = [];
    const listener = new Bursts((samples) => bursts.push(samples.length));
    const frame = (level: number) => Float32Array.from({ length: 160 }, (_, i) => (i % 2 ? level : -level));
    for (let i = 0; i < 30; i++) listener.push(frame(0.001)); // a quiet room
    for (let i = 0; i < 2000; i++) listener.push(frame(0.2)); // a fan comes on and stays on
    // A word said over the fan, then the fan alone: it is still heard as a burst.
    for (let i = 0; i < 60; i++) listener.push(frame(0.9));
    for (let i = 0; i < 80; i++) listener.push(frame(0.2));
    expect(bursts.length).toBeGreaterThan(0);
  });
});
