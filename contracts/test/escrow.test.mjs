// End-to-end tests for EmporosEscrow on an in-memory EVM.
// Usage: node contracts/test/escrow.test.mjs <soljson.js> <dir with node_modules (@ethereumjs/*, viem)>
import { createRequire } from "node:module";
import { readFileSync } from "node:fs";
import path from "node:path";
import { pathToFileURL } from "node:url";
import assert from "node:assert/strict";

const [soljsonPath, depsDir] = process.argv.slice(2);
const req = createRequire(path.resolve(depsDir, "package.json"));
const load = (name) => import(pathToFileURL(req.resolve(name)).href);
const { createVM } = await load("@ethereumjs/vm");
const { Common, Mainnet, Hardfork } = await load("@ethereumjs/common");
const { createBlock } = await load("@ethereumjs/block");
const { createAddressFromString, hexToBytes, bytesToHex } = await load("@ethereumjs/util");
const { encodeFunctionData, decodeFunctionResult, encodeDeployData, decodeErrorResult, keccak256, toHex } = await load("viem");

// ---- compile
const soljson = createRequire(import.meta.url)(path.resolve(soljsonPath));
const compile = soljson.cwrap("solidity_compile", "string", ["string", "number", "number"]);
const here = path.dirname(new URL(import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, "$1"));
const sources = {
  "EmporosEscrow.sol": { content: readFileSync(path.join(here, "..", "EmporosEscrow.sol"), "utf8") },
  "MockToken.sol": { content: readFileSync(path.join(here, "MockToken.sol"), "utf8") },
};
const out = JSON.parse(compile(JSON.stringify({
  language: "Solidity", sources,
  settings: { optimizer: { enabled: true, runs: 200 }, evmVersion: "paris", outputSelection: { "*": { "*": ["abi", "evm.bytecode.object"] } } },
}), 0, 0));
const errs = (out.errors ?? []).filter((e) => e.severity === "error");
if (errs.length) { console.log(errs.map((e) => e.formattedMessage).join("\n")); process.exit(1); }
const art = (file, name) => ({ abi: out.contracts[file][name].abi, bytecode: `0x${out.contracts[file][name].evm.bytecode.object}` });
const Escrow = art("EmporosEscrow.sol", "EmporosEscrow");
const Token = art("MockToken.sol", "MockToken");

// ---- chain
const common = new Common({ chain: Mainnet, hardfork: Hardfork.Paris });
const vm = await createVM({ common });
let now = 1_800_000_000n;
const block = () => createBlock({ header: { timestamp: now, number: 1n, gasLimit: 30_000_000n } }, { common });
const addr = (n) => createAddressFromString(`0x${n.toString(16).padStart(40, "0")}`);
const [DEPLOYER, BUYER, SUPPLIER, ARBITER, STRANGER] = [0xd1, 0xb1, 0x51, 0xa1, 0xee].map(addr);

async function call(from, to, abi, functionName, args = []) {
  const data = encodeFunctionData({ abi, functionName, args });
  const res = await vm.evm.runCall({ caller: from, to, data: hexToBytes(data), gasLimit: 5_000_000n, skipBalance: true, block: block() });
  if (res.execResult.exceptionError) {
    const ret = bytesToHex(res.execResult.returnValue);
    let reason = res.execResult.exceptionError.error;
    try { reason = decodeErrorResult({ abi, data: ret }).errorName; } catch { if (ret.length > 2) reason = `${reason} ${ret}`; }
    const e = new Error(reason); e.reason = reason; throw e;
  }
  return decodeFunctionResult({ abi, functionName, data: bytesToHex(res.execResult.returnValue) });
}
async function deploy(from, a, args = []) {
  const data = encodeDeployData({ abi: a.abi, bytecode: a.bytecode, args });
  const res = await vm.evm.runCall({ caller: from, data: hexToBytes(data), gasLimit: 10_000_000n, skipBalance: true, block: block() });
  if (res.execResult.exceptionError) throw new Error(`deploy failed: ${res.execResult.exceptionError.error}`);
  return res.createdAddress;
}
const reverts = async (p, name) => {
  try { await p; } catch (e) { assert.equal(e.reason, name, `expected ${name}, got ${e.reason}`); return; }
  assert.fail(`expected revert ${name}`);
};

const token = await deploy(DEPLOYER, Token);
const escrow = await deploy(DEPLOYER, Escrow, [token.toString(), ARBITER.toString()]);
const T = (fn, args, from = DEPLOYER) => call(from, token, Token.abi, fn, args);
const E = (fn, args, from) => call(from, escrow, Escrow.abi, fn, args);
const bal = async (a) => T("balanceOf", [a.toString()]);
const id = (s) => keccak256(toHex(s));
const DAY = 86_400n;
let passed = 0;
const test = async (name, fn) => { await fn(); passed++; console.log(`✔ ${name}`); };

await T("mint", [BUYER.toString(), 1_000_000n]);

await test("constructor wiring", async () => {
  assert.equal((await E("token", [], DEPLOYER)).toLowerCase(), token.toString());
  assert.equal((await E("arbiter", [], DEPLOYER)).toLowerCase(), ARBITER.toString());
});

await test("fund pulls tokens and locks the deal", async () => {
  await T("approve", [escrow.toString(), 100n], BUYER);
  await E("fund", [id("o1"), SUPPLIER.toString(), 100n, now + 3n * DAY], BUYER);
  assert.equal(await bal(escrow), 100n);
  assert.equal(await E("totalLocked", [], BUYER), 100n);
  const deal = await E("deals", [id("o1")], BUYER);
  assert.equal(deal[0].toLowerCase(), BUYER.toString());
  assert.equal(deal[5], 1); // Funded
});

await test("duplicate order id is rejected", async () => {
  await T("approve", [escrow.toString(), 100n], BUYER);
  await reverts(E("fund", [id("o1"), SUPPLIER.toString(), 100n, now + 3n * DAY], BUYER), "DealExists");
});

await test("invalid inputs are rejected", async () => {
  await reverts(E("fund", [id("bad1"), BUYER.toString(), 10n, now + DAY], BUYER), "InvalidInput"); // supplier == buyer
  await reverts(E("fund", [id("bad2"), SUPPLIER.toString(), 0n, now + DAY], BUYER), "InvalidInput"); // zero amount
  await reverts(E("fund", [id("bad3"), SUPPLIER.toString(), 10n, now - 1n], BUYER), "InvalidInput"); // past release
  await reverts(E("fund", [id("bad4"), SUPPLIER.toString(), 10n, now + 61n * DAY], BUYER), "InvalidInput"); // > 60 days
  await reverts(E("fund", ["0x" + "00".repeat(32), SUPPLIER.toString(), 10n, now + DAY], BUYER), "InvalidInput"); // empty id
});

await test("only the buyer can confirm; confirming pays the supplier", async () => {
  await reverts(E("confirmDelivery", [id("o1")], STRANGER), "NotAllowed");
  await reverts(E("confirmDelivery", [id("o1")], SUPPLIER), "NotAllowed");
  await E("confirmDelivery", [id("o1")], BUYER);
  assert.equal(await bal(SUPPLIER), 100n);
  assert.equal(await E("totalLocked", [], BUYER), 0n);
  const r = await E("reputation", [SUPPLIER.toString()], BUYER);
  assert.deepEqual([r[0], r[1], r[2], r[3], r[4]], [1, 1, 0, 0, 100n]);
  await reverts(E("confirmDelivery", [id("o1")], BUYER), "WrongStatus"); // no double release
});

await test("open claims a same-transaction deposit, and only that", async () => {
  await T("transfer", [escrow.toString(), 50n], BUYER);
  assert.equal(await E("unaccounted", [], BUYER), 50n);
  await E("open", [id("o2"), SUPPLIER.toString(), 50n, now + 2n * DAY], BUYER);
  assert.equal(await E("unaccounted", [], BUYER), 0n);
  await reverts(E("open", [id("o3"), SUPPLIER.toString(), 1n, now + 2n * DAY], BUYER), "InsufficientDeposit");
});

await test("claim waits for the release time, then pays", async () => {
  await reverts(E("claim", [id("o2")], SUPPLIER), "TooEarly");
  now += 2n * DAY;
  await E("claim", [id("o2")], STRANGER); // anyone may trigger it
  assert.equal(await bal(SUPPLIER), 150n);
  const r = await E("reputation", [SUPPLIER.toString()], BUYER);
  assert.deepEqual([r[0], r[1]], [2, 1]); // completed 2, confirmed 1
});

await test("dispute freezes funds; arbiter refunds", async () => {
  await T("approve", [escrow.toString(), 200n], BUYER);
  await E("fund", [id("o4"), SUPPLIER.toString(), 200n, now + 3n * DAY], BUYER);
  await reverts(E("dispute", [id("o4")], SUPPLIER), "NotAllowed");
  await E("dispute", [id("o4")], BUYER);
  now += 4n * DAY;
  await reverts(E("claim", [id("o4")], SUPPLIER), "WrongStatus"); // frozen past release time
  await reverts(E("resolve", [id("o4"), false], BUYER), "NotAllowed");
  const before = await bal(BUYER);
  await E("resolve", [id("o4"), false], ARBITER);
  assert.equal(await bal(BUYER), before + 200n);
  const r = await E("reputation", [SUPPLIER.toString()], BUYER);
  assert.deepEqual([r[2], r[3]], [1, 1]); // disputed 1, refunded 1
});

await test("arbiter can rule for the supplier", async () => {
  await T("approve", [escrow.toString(), 70n], BUYER);
  await E("fund", [id("o5"), SUPPLIER.toString(), 70n, now + 3n * DAY], BUYER);
  await E("dispute", [id("o5")], BUYER);
  await E("resolve", [id("o5"), true], ARBITER);
  assert.equal(await bal(SUPPLIER), 220n);
});

await test("dispute is not allowed after the release time", async () => {
  await T("approve", [escrow.toString(), 30n], BUYER);
  await E("fund", [id("o6"), SUPPLIER.toString(), 30n, now + DAY], BUYER);
  now += DAY;
  await reverts(E("dispute", [id("o6")], BUYER), "TooLate");
  await E("claim", [id("o6")], SUPPLIER);
});

await test("supplier can cancel and refund", async () => {
  await T("approve", [escrow.toString(), 40n], BUYER);
  await E("fund", [id("o7"), SUPPLIER.toString(), 40n, now + DAY], BUYER);
  await reverts(E("cancelBySupplier", [id("o7")], BUYER), "NotAllowed");
  const before = await bal(BUYER);
  await E("cancelBySupplier", [id("o7")], SUPPLIER);
  assert.equal(await bal(BUYER), before + 40n);
  await reverts(E("claim", [id("o7")], SUPPLIER), "WrongStatus");
});

await test("escrow never holds less than it owes", async () => {
  assert.ok((await bal(escrow)) >= (await E("totalLocked", [], BUYER)));
  assert.equal(await E("totalLocked", [], BUYER), 0n);
});

await test("only the arbiter can change the arbiter", async () => {
  await reverts(E("setArbiter", [STRANGER.toString()], STRANGER), "NotAllowed");
  await reverts(E("setArbiter", ["0x" + "00".repeat(20)], ARBITER), "InvalidInput");
  await E("setArbiter", [STRANGER.toString()], ARBITER);
  assert.equal((await E("arbiter", [], BUYER)).toLowerCase(), STRANGER.toString());
});

console.log(`\n${passed} escrow tests passed`);
