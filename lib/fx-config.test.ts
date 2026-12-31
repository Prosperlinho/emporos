import assert from "node:assert/strict";
import { test } from "node:test";
import { FxConfigurationError, liveFxProviderConfigured, selectLiveFxProvider } from "./fx/config.ts";

test("live FX never falls back to a placeholder rate when the 0x API key is missing", () => {
  assert.throws(
    () => selectLiveFxProvider("0x", false),
    (error: unknown) => error instanceof FxConfigurationError && error.message.includes("ZEROX_API_KEY"),
  );
  assert.equal(liveFxProviderConfigured("0x", false), false);
});

test("configured 0x is selected as the live FX provider", () => {
  assert.equal(selectLiveFxProvider("0x", true), "0x");
  assert.equal(liveFxProviderConfigured("0x", true), true);
});

test("unsupported FX providers are reported instead of silently switching", () => {
  assert.throws(
    () => selectLiveFxProvider("textile", true),
    (error: unknown) => error instanceof FxConfigurationError && error.message.includes("Set FX_PROVIDER=0x"),
  );
  assert.equal(liveFxProviderConfigured("textile", true), false);
});
