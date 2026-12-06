import assert from "node:assert/strict";
import test from "node:test";
import { derP256SignatureToRaw } from "./passkey-signature.ts";

function buffer(bytes: number[]): ArrayBuffer {
  return Uint8Array.from(bytes).buffer;
}

test("DER P-256 signatures are converted to fixed-width raw form", () => {
  const der = buffer([
    0x30, 0x44,
    0x02, 0x20, ...Array.from({ length: 32 }, (_, i) => i + 1),
    0x02, 0x20, ...Array.from({ length: 32 }, (_, i) => 0x40 + i),
  ]);
  const raw = derP256SignatureToRaw(der);
  assert.equal(raw.length, 64);
  assert.equal(raw[0], 1);
  assert.equal(raw[31], 32);
  assert.equal(raw[32], 0x40);
  assert.equal(raw[63], 0x5f);
});

test("DER P-256 signatures strip the sign-padding byte", () => {
  const der = buffer([
    0x30, 0x45,
    0x02, 0x21, 0x00, ...Array.from({ length: 32 }, (_, i) => i + 1),
    0x02, 0x20, ...Array.from({ length: 32 }, (_, i) => 0x40 + i),
  ]);
  const raw = derP256SignatureToRaw(der);
  assert.equal(raw[0], 1);
  assert.equal(raw[31], 32);
  assert.equal(raw[63], 0x5f);
});

test("malformed DER P-256 signatures are rejected", () => {
  assert.throws(() => derP256SignatureToRaw(buffer([0x30, 0x02, 0x02, 0x00])));
  assert.throws(() => derP256SignatureToRaw(buffer([0x30, 0x06, 0x02, 0x01, 0x80, 0x02, 0x01, 0x01])));
});
