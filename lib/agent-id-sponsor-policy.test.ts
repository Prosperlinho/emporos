import assert from "node:assert/strict";
import test from "node:test";
import { isWithinSponsorCap, nativeFeeShortfall } from "./agent-id-sponsor-policy.ts";

test("native fee sponsorship covers only the quoted shortfall", () => {
  assert.equal(nativeFeeShortfall(12n, 5n), 7n);
  assert.equal(nativeFeeShortfall(5n, 12n), 0n);
});

test("sponsorship cannot exceed the business cap", () => {
  assert.equal(isWithinSponsorCap(7n, 3n, 10n), true);
  assert.equal(isWithinSponsorCap(7n, 4n, 10n), false);
});

test("negative fee values are rejected", () => {
  assert.throws(() => nativeFeeShortfall(-1n, 0n), RangeError);
  assert.throws(() => isWithinSponsorCap(0n, -1n, 1n), RangeError);
});
