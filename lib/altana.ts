// Altana agent wallet (browser). On-chain enforced agent limits on Celo mainnet:
//
//  • The owner's Altana smart wallet is controlled by a passkey (Face ID / fingerprint).
//  • The agent gets a session key whose permissions live on-chain: it may only call
//    cNGN.transfer, up to a cNGN cap per day/week, until it expires. Calls outside that
//    revert at validation, even if this browser is compromised.
//  • Which supplier receives the money is still checked by Emporos before every payment
//    (Altana restricts contract + function, not the recipient).
//  • Revoking is one on-chain transaction; funds stay in the owner's Altana wallet.
//
// The SDK is loaded on demand so it never weighs on pages that don't use it.
import { bytesToHex, encodeFunctionData, erc20Abi, getAddress, hexToBytes, parseEther, type Hex } from "viem";
import type { PasskeyCredential } from "@altananetwork/sdk";
import { ATTRIBUTION_CODE, CNGN_ADDRESS } from "./chain/config.ts";
import { PaymentError } from "./chain/tx.ts";
import { encodeEscrow, ESCROW_ADDRESS, openCalls } from "./escrow/index.ts";
import { koboToTokenUnits, toKobo } from "./money.ts";
import { derP256SignatureToRaw } from "./passkey-signature.ts";
import type { AgentPolicy } from "./types.ts";

const CNGN_DECIMALS = 6; // verified on-chain for 0xF6829D…271a4f
const sessionKeyName = (businessId: string) => `emporos.altana.sessionKey.${businessId}`;
const sessionName = (businessId: string) => `emporos.altana.session.${businessId}`;
const credentialName = (walletAddress: string) => `emporos.altana.passkey.${walletAddress.toLowerCase()}`;

type Sdk = typeof import("@altananetwork/sdk");
let sdkPromise: Promise<Sdk> | null = null;
const sdk = () => (sdkPromise ??= import("@altananetwork/sdk"));

async function client() {
  const s = await sdk();
  // agentIdentity off: Emporos registers its ERC-8004 identity itself (Settings → Agent identity).
  // Emporos only ever acts on Celo. CELO's default provisionAlso names
  // Ethereum, which adds an Ethereum-mainnet registry leg to session grants
  // priced back in CELO (~23 CELO for activation). Dropping it keeps grants
  // Celo-only and the relay fee small.
  return s.createClient({ chains: [{ ...s.CELO, provisionAlso: [] }], agentIdentity: false, ...(ATTRIBUTION_CODE ? { appCode: ATTRIBUTION_CODE } : {}) });
}

function requireCngn() {
  if (!CNGN_ADDRESS) throw new PaymentError("config", "Set NEXT_PUBLIC_CNGN_ADDRESS first.");
  if (!ATTRIBUTION_CODE) throw new PaymentError("config", "Set NEXT_PUBLIC_ATTRIBUTION_CODE first.");
  return CNGN_ADDRESS;
}

function friendly(error: unknown): Error {
  const message = error instanceof Error ? error.message : String(error);
  const invalidUserHandle = /Passkey userHandle is (\d+) bytes \(got 0x[0-9a-f]+\), expected 20 \(an Ethereum address\)/i.exec(message);
  if (invalidUserHandle) {
    if (Number(invalidUserHandle[1]) === 16) {
      return new Error(
        "That was your Emporos sign-in passkey, not the passkey for your Emporos balance. Choose the passkey you created when setting up the balance. Keep funds elsewhere until that balance passkey verifies.",
      );
    }
    return new Error(
      "The selected passkey is not linked to an Emporos balance wallet. Choose the passkey you created when setting up the balance. Keep funds elsewhere until it verifies.",
    );
  }
  const missingKeyStore = /Picked passkey resolves to wallet (0x[0-9a-f]{40}), but that wallet has no keys registered in KeyStore yet/i.exec(message);
  if (missingKeyStore) {
    return new Error(
      `Altana found wallet ${missingKeyStore[1]}, but its KeyStore has no registered admin key. This happens when a passkey wallet has never completed its first transaction. Emporos can recover wallets created after the recovery update; this older wallet has no saved recovery record here. Your funds remain at that address. Do not create another wallet or send funds elsewhere; contact Altana support and share the wallet address to ask about recovery.`,
    );
  }
  if (/NotAllowed|abort|cancel/i.test(message)) return new Error("Cancelled. Tap the button to try again.");
  if (/Altana could not grant|Could not sponsor|pool allowance|fee pool/i.test(message)) return new Error(message.slice(0, 400));
  if (/fee|insufficient|short by|not enough|balance/i.test(message)) {
    return new Error(`This Celo transaction needs CELO for its relay fee, and the fee pool top-up did not cover it. Add a little CELO to your Emporos balance and try again. (${message.slice(0, 200)})`);
  }
  if (/no (passkey|credential)|not found.*passkey|recover/i.test(message)) {
    return new Error("This phone doesn't have the fingerprint for that account. Use the phone you set it up on, or sign in there.");
  }
  if (/RPC Request failed|relay/i.test(message)) {
    return new Error("The payment service didn't accept that right now. Wait a minute and try again. Nothing was sent.");
  }
  return new Error(message.slice(0, 300));
}

function saveCredential(walletAddress: string, credential: PasskeyCredential): void {
  try {
    localStorage.setItem(credentialName(walletAddress), JSON.stringify(credential));
  } catch {
    throw new Error(`Wallet ${walletAddress} was created, but Emporos couldn't save its recovery details on this device. It is not funded. Do not send money to it or create another wallet; keep this passkey and contact Altana support for guidance.`);
  }
}

function checkCredentialStorage(): void {
  const key = credentialName("storage-check");
  try {
    localStorage.setItem(key, "ok");
    localStorage.removeItem(key);
  } catch {
    throw new Error("This browser can't save wallet recovery details. Enable browser storage before creating or funding an Emporos balance.");
  }
}

function storedCredential(walletAddress: string): PasskeyCredential | null {
  try {
    const value: unknown = JSON.parse(localStorage.getItem(credentialName(walletAddress)) ?? "null");
    if (
      typeof value === "object" &&
      value !== null &&
      "kind" in value &&
      value.kind === "webauthn" &&
      "id" in value &&
      typeof value.id === "string" &&
      value.id.length > 0 &&
      value.id.length <= 1024 &&
      "publicKey" in value &&
      typeof value.publicKey === "string" &&
      /^0x[0-9a-f]{128}$/i.test(value.publicKey) &&
      (!("rpId" in value) || typeof value.rpId === "string")
    ) {
      return value as PasskeyCredential;
    }
  } catch {
    return null;
  }
  return null;
}

export function hasSavedAltanaCredential(walletAddress: string): boolean {
  try {
    return storedCredential(getAddress(walletAddress))?.kind === "webauthn";
  } catch {
    return false;
  }
}

function base64Url(bytes: Uint8Array): string {
  let binary = "";
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

function arrayBuffer(bytes: Uint8Array): ArrayBuffer {
  const copy = new ArrayBuffer(bytes.length);
  new Uint8Array(copy).set(bytes);
  return copy;
}

function decodeBase64Url(value: string): Uint8Array {
  const base64 = value.replace(/-/g, "+").replace(/_/g, "/");
  const binary = atob(base64 + "=".repeat((4 - base64.length % 4) % 4));
  return Uint8Array.from(binary, (character) => character.charCodeAt(0));
}

/** Verify the saved recovery credential with a real WebAuthn assertion before showing deposit details. */
export async function verifyAltanaRecovery(walletAddress: string): Promise<void> {
  const expectedAddress = getAddress(walletAddress);
  let credential = storedCredential(expectedAddress);
  if (!credential) {
    const c = await client();
    let recovered: Awaited<ReturnType<typeof c.recoverFromPasskey>>;
    try {
      recovered = await c.recoverFromPasskey();
    } catch (error) {
      throw friendly(error);
    }
    if (getAddress(recovered.address) !== expectedAddress) throw new Error("That passkey belongs to a different Emporos balance.");
    credential = recovered.signer.credential;
    saveCredential(expectedAddress, credential);
  }
  if (credential.kind !== "webauthn") throw new Error("This balance does not have a browser passkey recovery credential. Do not fund it.");

  const rpId = credential.rpId ?? window.location.hostname;
  const challenge = crypto.getRandomValues(new Uint8Array(32));
  let assertion: Credential | null;
  try {
    assertion = await navigator.credentials.get({
      publicKey: {
        challenge: arrayBuffer(challenge),
        rpId,
        allowCredentials: [{ type: "public-key", id: arrayBuffer(decodeBase64Url(credential.id)) }],
        userVerification: "required",
        timeout: 60_000,
      },
    });
  } catch (error) {
    throw friendly(error);
  }
  if (!assertion || assertion.type !== "public-key") {
    throw new Error("Passkey verification was cancelled or this device could not verify the saved credential.");
  }

  const rawResponse = (assertion as PublicKeyCredential).response;
  if (!("signature" in rawResponse) || !("authenticatorData" in rawResponse)) {
    throw new Error("The device returned an invalid passkey response. Do not fund this balance.");
  }
  const response = rawResponse as AuthenticatorAssertionResponse;
  if (!response.userHandle) throw new Error("This passkey did not return a wallet identifier. Do not fund this balance.");
  if (response.userHandle.byteLength === 16) {
    throw new Error("That was your Emporos sign-in passkey, not the passkey for your Emporos balance. Choose the passkey you created when setting up the balance. Keep funds elsewhere until that balance passkey verifies.");
  }
  if (response.userHandle.byteLength !== 20) throw new Error("This passkey is not linked to an Emporos balance wallet. Do not fund this balance.");
  if (getAddress(bytesToHex(new Uint8Array(response.userHandle))) !== expectedAddress) {
    throw new Error("This passkey belongs to a different Emporos balance. Do not fund this balance.");
  }
  const clientData = JSON.parse(new TextDecoder().decode(response.clientDataJSON)) as { type?: string; challenge?: string; origin?: string };
  if (assertion.id !== credential.id || clientData.type !== "webauthn.get" || clientData.challenge !== base64Url(challenge) || clientData.origin !== window.location.origin) {
    throw new Error("The passkey response did not match this wallet and website. Do not fund this balance.");
  }

  const authenticatorData = new Uint8Array(response.authenticatorData);
  if (authenticatorData.length < 37 || (authenticatorData[32]! & 0x05) !== 0x05) {
    throw new Error("The passkey did not confirm user verification. Do not fund this balance.");
  }
  const rpIdHash = new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(rpId)));
  if (rpIdHash.some((byte, index) => byte !== authenticatorData[index])) {
    throw new Error("This passkey was created for a different website. Do not fund this balance.");
  }

  const clientDataHash = new Uint8Array(await crypto.subtle.digest("SHA-256", response.clientDataJSON));
  const signedData = new Uint8Array(authenticatorData.length + clientDataHash.length);
  signedData.set(authenticatorData);
  signedData.set(clientDataHash, authenticatorData.length);
  const publicKeyBytes = hexToBytes(credential.publicKey);
  const publicKey = new Uint8Array(65);
  publicKey[0] = 0x04;
  publicKey.set(publicKeyBytes, 1);
  const cryptoKey = await crypto.subtle.importKey("raw", publicKey, { name: "ECDSA", namedCurve: "P-256" }, false, ["verify"]);
  const valid = await crypto.subtle.verify(
    { name: "ECDSA", hash: "SHA-256" },
    cryptoKey,
    arrayBuffer(derP256SignatureToRaw(response.signature)),
    arrayBuffer(signedData),
  );
  if (!valid) throw new Error("This device could not verify the wallet's saved passkey. Do not fund this balance.");
}

/** Create a passkey wallet and persist its public recovery handle before it is funded. */
export async function setUpAltanaWallet(name = "Emporos balance"): Promise<`0x${string}`> {
  try {
    checkCredentialStorage();
    const c = await client();
    const wallet = await c.createPasskeyWallet({ name, rpId: window.location.hostname });
    const address = getAddress(wallet.address);
    saveCredential(address, wallet.signer.credential);
    return address;
  } catch (error) {
    throw friendly(error);
  }
}

/** Recover an existing wallet, including an unactivated wallet created on this device by Emporos. */
export async function recoverAltanaWallet(walletAddress?: string): Promise<`0x${string}`> {
  const { admin } = await unlockAdmin(walletAddress);
  return getAddress(admin.address);
}

const CELO_CHAIN_ID = 42220;

function requiredNativeBalance(
  balances: readonly {
    chainId?: number;
    address?: string;
    payer?: string;
    token?: string;
    feeToken?: string;
    needed: bigint;
    reason?: string;
  }[],
  walletAddress: string,
  nativeToken: string,
): bigint {
  const payer = getAddress(walletAddress).toLowerCase();
  // Altana quote balances are per payer, chain and token. The native token
  // is the zero address on every chain, so matching payer + token alone
  // also summed other chains' native needs (e.g. the Ethereum provisioning
  // leg) as if they were CELO — inflating the top-up request past the
  // whole fee pool and producing a false "pool is empty". Only the Celo
  // row is a CELO amount the pool can cover.
  const matching = balances.filter((balance) => {
    const who = (balance.address ?? balance.payer ?? "").toLowerCase();
    const token = (balance.token ?? balance.feeToken ?? "").toLowerCase();
    return balance.chainId === CELO_CHAIN_ID && who === payer && token === nativeToken.toLowerCase();
  });
  if (!matching.length) {
    // Fallback: request a small amount; server only sends the actual on-chain shortfall.
    return parseEther("0.02");
  }
  // Don't throw on `reason` (often "insufficient balance") — that's why we're sponsoring.
  const needed = matching.reduce((total, balance) => total + balance.needed, 0n);
  // If quote reports 0 but also flagged a reason, use fallback so we still top up.
  if (needed === 0n && matching.some((balance) => balance.reason)) return parseEther("0.02");
  return needed > 0n ? needed : parseEther("0.01");
}

export async function sponsorCeloShortfall(neededWei: bigint, recipient?: string): Promise<void> {
  // The pool sponsors at most its per-business cap (1 CELO by default).
  // Never ask it for more than that: an inflated quote figure would
  // otherwise be reported as "pool is empty" even with CELO sitting in it.
  const cappedWei = neededWei > parseEther("1") ? parseEther("1") : neededWei;
  const response = await fetch("/api/agent-id-sponsor", {
    method: "POST",
    credentials: "same-origin",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ neededWei: cappedWei.toString(), ...(recipient ? { recipient } : {}) }),
  });
  const result = await response.json() as { error?: string };
  if (!response.ok) throw new Error(result.error || "The Emporos CELO fee pool could not fund this action.");
}

/**
 * Quote an Altana execute and top up the wallet's CELO fee shortfall from the
 * Emporos pool, so a wallet with cNGN but no CELO can still pay. Every
 * execute path (agent payment, owner payment, escrow action, withdrawal)
 * must run this first — sponsoring only activation left payments failing
 * with "no gas" even when the pool was configured.
 */
async function sponsorExecuteFee(
  c: Awaited<ReturnType<typeof client>>,
  s: Sdk,
  opts: Parameters<typeof c.execute>[0],
): Promise<void> {
  let quote;
  try {
    quote = await c.quoteExecute(opts);
  } catch {
    // Quote can fail when the wallet has no CELO for fees. Sponsor a small amount, then re-quote.
    await sponsorCeloShortfall(parseEther("0.01"));
    quote = await c.quoteExecute(opts);
  }
  if (quote.feeToken?.toLowerCase() !== s.NATIVE_TOKEN.toLowerCase()) {
    throw new Error("Altana did not return a CELO fee quote. Nothing was sent.");
  }
  await sponsorCeloShortfall(quote.fee + quote.value);
}

/**
 * Step 2: grant the agent's session key, with its cap and expiry written on-chain.
 * A capped CELO fee-pool top-up covers the quoted fee shortfall when available.
 */
export async function grantAltanaSession(
  businessId: string,
  walletAddress: `0x${string}`,
  limits: { spendCap: string; period: "day" | "week"; expiresAt: string; allowlist: `0x${string}`[] },
): Promise<AgentPolicy> {
  const cngn = requireCngn();
  try {
    const s = await sdk();
    const { c, admin } = await unlockAdmin(walletAddress);
    const sessionSigner = s.createPrivateKeySigner();
    const expiry = Math.floor(new Date(limits.expiresAt).getTime() / 1000);
    const grantOptions = {
      wallet: admin,
      signer: admin.signer,
      sessionSigner,
      expiry,
      // Skip the KeyStore registry write: Altana prices that registration at
      // ~23 CELO through its relay, which neither users nor the fee pool
      // should pay. An account-only session enforces the same permissions
      // and expiry; it is only invisible to third-party KeyStore verifiers,
      // and can be registered later if that ever matters.
      register: false,
      feeToken: s.NATIVE_TOKEN,
      feeSpendLimit: parseEther("0.05"),
      permissions: {
        calls: [
          { to: cngn, signature: "transfer(address,uint256)" },
          ...(ESCROW_ADDRESS ? [{ to: ESCROW_ADDRESS, signature: "open(bytes32,address,uint256,uint64)" }] : []),
        ],
        spend: [{ token: cngn, limit: koboToTokenUnits(toKobo(limits.spendCap), CNGN_DECIMALS), period: limits.period }],
      },
    };
    // Sponsor BEFORE quoting/signing: a wallet with no CELO can fail the
    // quote itself, and the passkey prompt only appears once the grant is
    // actually submitted — without this, activation died with a relay-fee
    // error and no fingerprint prompt ever showed.
    try {
      await sponsorCeloShortfall(parseEther("0.05"));
    } catch (e) {
      const msg = e instanceof Error ? e.message : String(e);
      throw new Error(`Could not sponsor CELO fee for activation: ${msg}`);
    }
    let quote;
    try {
      quote = await c.quoteGrantSession(grantOptions);
    } catch {
      await sponsorCeloShortfall(parseEther("0.05"));
      quote = await c.quoteGrantSession(grantOptions);
    }
    if (!quote.complete) {
      await sponsorCeloShortfall(parseEther("0.05"));
      quote = await c.quoteGrantSession(grantOptions);
    }
    if (!quote.complete) {
      const reasons = (quote.lines ?? [])
        .filter((line: { fee?: bigint }) => line.fee === undefined)
        .map((line: { kind: string; chainId: number; reason?: string; deferred?: boolean }) =>
          `${line.kind} on ${line.chainId}${line.deferred ? " (deferred)" : ""}${line.reason ? `: ${line.reason}` : ""}`)
        .join("; ");
      // Don't abort on an incomplete quote: a deferred or non-Celo leg can
      // leave a line unpriced while the Celo grant itself is fine. Sponsor
      // what was quoted and let the grant result speak; its leg reasons are
      // surfaced below if it truly fails.
      console.warn("[altana] incomplete grant quote:", reasons || "no leg detail");
    }
    await sponsorCeloShortfall(requiredNativeBalance(quote.balances, walletAddress, s.NATIVE_TOKEN));
    let result = await c.grantSession(grantOptions);
    if (result.status !== "granted") {
      // One retry after a further top-up: granting again with the same
      // session signer is safe (a registered key is not written twice).
      await sponsorCeloShortfall(parseEther("0.05"));
      result = await c.grantSession(grantOptions);
    }
    if (result.status !== "granted") {
      const failed = result.legs
        .filter((leg) => leg.status === "FAILED")
        .map((leg) => `${leg.kind} on ${leg.chainId}${leg.reason ? `: ${leg.reason}` : ""}${leg.rootRegistration?.reason ? ` (root: ${leg.rootRegistration.reason})` : ""}`);
      throw new Error(`Altana could not grant the session (${failed.join("; ") || "unknown step"}).`);
    }
    localStorage.setItem(sessionKeyName(businessId), sessionSigner._privateKey);
    localStorage.setItem(sessionName(businessId), JSON.stringify(s.serializeSession(result)));
    return {
      provider: "altana",
      address: getAddress(walletAddress),
      spendCap: limits.spendCap,
      spent: "0",
      allowlist: limits.allowlist,
      createdAt: new Date().toISOString(),
      expiresAt: limits.expiresAt,
      ...(result.transactionHash ? { grantTx: result.transactionHash } : {}),
      sessionPublicKey: result.publicKey,
      period: limits.period,
    };
  } catch (error) {
    throw friendly(error);
  }
}

export function hasAltanaSession(businessId: string): boolean {
  return typeof localStorage !== "undefined" && Boolean(localStorage.getItem(sessionKeyName(businessId)) && localStorage.getItem(sessionName(businessId)));
}

/** Agent payment: cNGN transfer from the Altana wallet, signed by the session key, attribution-tagged by the SDK. */
export type EscrowArgs = { orderKey: Hex; releaseAt: bigint };

/** Supplier payment calls: lock in escrow (atomic transfer + open) when configured, else a plain transfer. */
function paymentCalls(cngn: `0x${string}`, recipient: string, amount: bigint, escrow?: EscrowArgs) {
  const to = getAddress(recipient);
  if (escrow && ESCROW_ADDRESS) return openCalls(ESCROW_ADDRESS, cngn, escrow.orderKey, to, amount, escrow.releaseAt);
  return [{ to: cngn, value: 0n, data: encodeFunctionData({ abi: erc20Abi, functionName: "transfer", args: [to, amount] }) }];
}

export async function payWithAltana(businessId: string, recipient: string, amountNaira: string, escrow?: EscrowArgs): Promise<Hex> {
  const cngn = requireCngn();
  const key = localStorage.getItem(sessionKeyName(businessId)) as Hex | null;
  const stored = localStorage.getItem(sessionName(businessId));
  if (!key || !stored) throw new PaymentError("config", "This device doesn't hold the Altana session key. Revoke and grant a new one here.");
  const s = await sdk();
  const c = await client();
  const session = s.deserializeSession(JSON.parse(stored), s.signerFromPrivateKey(key));
  const amount = koboToTokenUnits(toKobo(amountNaira), CNGN_DECIMALS);
  let result;
  try {
    const executeOpts = {
      session,
      // Skip the KeyStore registry write: Altana prices that registration at
      // ~23 CELO through its relay, which neither users nor the fee pool
      // should pay. An account-only session enforces the same permissions
      // and expiry; it is only invisible to third-party KeyStore verifiers,
      // and can be registered later if that ever matters.
      register: false,
      feeToken: s.NATIVE_TOKEN,
      calls: paymentCalls(cngn, recipient, amount, escrow),
    };
    await sponsorExecuteFee(c, s, executeOpts);
    result = await c.execute(executeOpts);
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    throw new PaymentError(/limit|spend|exceed|expired|unauthori/i.test(message) ? "reverted" : "unknown", `Altana refused the payment: ${message.slice(0, 300)}`);
  }
  if (result.status === "FAILED") throw new PaymentError("reverted", "The payment failed on-chain. Nothing was sent.", result.transactionHash);
  if (!result.transactionHash) throw new PaymentError("unconfirmed", `Payment submitted (${result.callsId}) but not confirmed yet. Check the Altana wallet before retrying.`);
  return result.transactionHash;
}

/** Revoke the session on-chain (passkey prompt). Funds stay in the owner's Altana wallet. */
export async function revokeAltanaSession(businessId: string, policy: AgentPolicy): Promise<Hex | undefined> {
  try {
    const { c, admin } = await unlockAdmin(policy.address);
    if (!policy.sessionPublicKey) throw new Error("No session on record to revoke.");
    const s = await sdk();
    const result = await c.revokeSession({ wallet: admin, signer: admin.signer, session: policy.sessionPublicKey as Hex, feeToken: s.NATIVE_TOKEN });
    localStorage.removeItem(sessionKeyName(businessId));
    localStorage.removeItem(sessionName(businessId));
    return (result as { transactionHash?: Hex }).transactionHash;
  } catch (error) {
    throw friendly(error);
  }
}


/** The owner's admin handle, unlocked with their fingerprint / Face ID. */
async function unlockAdmin(walletAddress?: string) {
  const c = await client();
  const s = await sdk();
  if (walletAddress) {
    const expectedAddress = getAddress(walletAddress);
    const credential = storedCredential(expectedAddress);
    if (credential) {
      return {
        c,
        admin: { address: expectedAddress, signer: s.signerFromPasskey(credential) },
      };
    }
  }
  try {
    const admin = await c.recoverFromPasskey();
    if (walletAddress && admin.address.toLowerCase() !== walletAddress.toLowerCase()) {
      throw new Error("This fingerprint belongs to a different Emporos balance.");
    }
    return { c, admin };
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    const missingKeyStore = /Picked passkey resolves to wallet (0x[0-9a-f]{40}), but that wallet has no keys registered in KeyStore yet/i.exec(message);
    if (!missingKeyStore) throw friendly(error);

    const recoveredAddress = getAddress(missingKeyStore[1]!);
    if (walletAddress && recoveredAddress.toLowerCase() !== walletAddress.toLowerCase()) {
      throw new Error("The selected passkey belongs to a different Emporos balance.");
    }
    const credential = storedCredential(recoveredAddress);
    if (!credential) throw friendly(error);
    return {
      c,
      admin: { address: recoveredAddress, signer: s.signerFromPasskey(credential) },
    };
  }
}

/**
 * Register the agent's public ID (ERC-8004) from the Altana wallet. Passkey wallets are not
 * registered automatically, so this asks once. Never throws for "already registered".
 */
export async function registerAltanaAgentId(
  walletAddress: string,
  identity: { name: string; description: string; endpoint: string },
): Promise<{ agentId: string; registry: string; transactionHash?: string } | null> {
  try {
    if (!ATTRIBUTION_CODE) throw new PaymentError("config", "Set NEXT_PUBLIC_ATTRIBUTION_CODE before registering the Agent ID. Nothing was sent.");
    const { c, admin } = await unlockAdmin(walletAddress);
    const s = await sdk();
    const address = getAddress(walletAddress);
    if (await s.erc8004AgentCount(s.CELO, address) > 0n) return null;
    const record = s.agentIdentityFile(s.CELO, address, identity);
    const uri = s.encodeErc8004AgentUri(record);
    const call = s.buildErc8004RegisterCall(s.CELO.chainId, uri, [s.ALTANA_AGENT_TAG]);
    let quote;
    try {
      quote = await c.quoteExecute({
        wallet: admin,
        signer: admin.signer,
        calls: call,
        // Skip the KeyStore registry write: Altana prices that registration at
      // ~23 CELO through its relay, which neither users nor the fee pool
      // should pay. An account-only session enforces the same permissions
      // and expiry; it is only invisible to third-party KeyStore verifiers,
      // and can be registered later if that ever matters.
      register: false,
      feeToken: s.NATIVE_TOKEN,
      });
    } catch {
      // Quote can fail when wallet has no CELO for fees. Sponsor a small amount then retry.
      await sponsorCeloShortfall(parseEther("0.01"));
      quote = await c.quoteExecute({
        wallet: admin,
        signer: admin.signer,
        calls: call,
        // Skip the KeyStore registry write: Altana prices that registration at
      // ~23 CELO through its relay, which neither users nor the fee pool
      // should pay. An account-only session enforces the same permissions
      // and expiry; it is only invisible to third-party KeyStore verifiers,
      // and can be registered later if that ever matters.
      register: false,
      feeToken: s.NATIVE_TOKEN,
      });
    }
    if (quote.feeToken?.toLowerCase() !== s.NATIVE_TOKEN.toLowerCase()) {
      throw new Error("Altana did not return a CELO fee quote. Nothing was sent.");
    }
    await sponsorCeloShortfall(quote.fee + quote.value);
    const outcome = await c.registerAgentIdentity({
      wallet: admin,
      signer: admin.signer,
      identity,
      // Skip the KeyStore registry write: Altana prices that registration at
      // ~23 CELO through its relay, which neither users nor the fee pool
      // should pay. An account-only session enforces the same permissions
      // and expiry; it is only invisible to third-party KeyStore verifiers,
      // and can be registered later if that ever matters.
      register: false,
      feeToken: s.NATIVE_TOKEN,
    });
    if (outcome.status === "registered") {
      return { agentId: outcome.agentId, registry: outcome.registry, ...(outcome.transactionHash ? { transactionHash: outcome.transactionHash } : {}) };
    }
    if (outcome.status === "skipped" && outcome.reason === "already-registered") return null;
    throw new Error(outcome.status === "failed" ? outcome.reason : `Agent ID was not created (${outcome.reason}).`);
  } catch (error) {
    throw friendly(error);
  }
}

/** Owner-approved payment from the Emporos balance, confirmed with fingerprint / Face ID. */
export async function payAsOwnerWithAltana(walletAddress: string, recipient: string, amountNaira: string, escrow?: EscrowArgs): Promise<Hex> {
  const cngn = requireCngn();
  let result;
  try {
    const { c, admin } = await unlockAdmin(walletAddress);
    const s = await sdk();
    const amount = koboToTokenUnits(toKobo(amountNaira), CNGN_DECIMALS);
    const executeOpts = {
      wallet: admin,
      signer: admin.signer,
      // Skip the KeyStore registry write: Altana prices that registration at
      // ~23 CELO through its relay, which neither users nor the fee pool
      // should pay. An account-only session enforces the same permissions
      // and expiry; it is only invisible to third-party KeyStore verifiers,
      // and can be registered later if that ever matters.
      register: false,
      feeToken: s.NATIVE_TOKEN,
      calls: paymentCalls(cngn, recipient, amount, escrow),
    };
    await sponsorExecuteFee(c, s, executeOpts);
    result = await c.execute(executeOpts);
  } catch (error) {
    const e = friendly(error);
    throw new PaymentError(/cancel/i.test(e.message) ? "rejected" : "unknown", e.message);
  }
  if (result.status === "FAILED") throw new PaymentError("reverted", "The payment failed. Nothing was sent.", result.transactionHash);
  if (!result.transactionHash) throw new PaymentError("unconfirmed", "Payment sent but not confirmed yet. Check your orders before trying again.");
  return result.transactionHash;
}

/**
 * Escrow actions from an Altana wallet, confirmed with fingerprint / Face ID:
 * the shop confirms delivery or disputes; the supplier claims or cancels.
 */
export async function escrowActionWithAltana(
  walletAddress: string,
  action: "confirmDelivery" | "dispute" | "claim" | "cancelBySupplier",
  orderKey: Hex,
): Promise<Hex> {
  if (!ESCROW_ADDRESS) throw new Error("Pay-on-delivery isn't switched on.");
  let result;
  try {
    const { c, admin } = await unlockAdmin(walletAddress);
    const s = await sdk();
    const executeOpts = {
      wallet: admin,
      signer: admin.signer,
      // Skip the KeyStore registry write: Altana prices that registration at
      // ~23 CELO through its relay, which neither users nor the fee pool
      // should pay. An account-only session enforces the same permissions
      // and expiry; it is only invisible to third-party KeyStore verifiers,
      // and can be registered later if that ever matters.
      register: false,
      feeToken: s.NATIVE_TOKEN,
      calls: [{ to: ESCROW_ADDRESS, value: 0n, data: encodeEscrow[action](orderKey) }],
    };
    await sponsorExecuteFee(c, s, executeOpts);
    result = await c.execute(executeOpts);
  } catch (error) {
    throw friendly(error);
  }
  if (result.status === "FAILED") throw new Error("That didn't go through on Celo. Nothing changed.");
  if (!result.transactionHash) throw new Error("Sent, but not confirmed yet. Refresh in a minute.");
  return result.transactionHash;
}

/**
 * Send money out of an Emporos balance / payout account to any Celo address
 * (e.g. an exchange deposit address to cash out). Confirmed with fingerprint / Face ID.
 */
export async function sendFromAltana(walletAddress: string, token: `0x${string}`, to: string, amount: bigint, sponsorFee = false): Promise<Hex> {
  if (amount <= 0n) throw new Error("Enter an amount to send.");
  let result;
  try {
    const { c, admin } = await unlockAdmin(walletAddress);
    const s = await sdk();
    const call = { to: token, value: 0n, data: encodeFunctionData({ abi: erc20Abi, functionName: "transfer", args: [getAddress(to), amount] }) };
    if (sponsorFee) {
      try {
        let quote;
        try {
          quote = await c.quoteExecute({
            wallet: admin,
            signer: admin.signer,
            calls: call,
            // Skip the KeyStore registry write: Altana prices that registration at
      // ~23 CELO through its relay, which neither users nor the fee pool
      // should pay. An account-only session enforces the same permissions
      // and expiry; it is only invisible to third-party KeyStore verifiers,
      // and can be registered later if that ever matters.
      register: false,
      feeToken: s.NATIVE_TOKEN,
          });
        } catch {
          // Quote can fail when wallet has no CELO for fees. Sponsor a small amount then retry.
          await sponsorCeloShortfall(parseEther("0.01"));
          quote = await c.quoteExecute({
            wallet: admin,
            signer: admin.signer,
            calls: call,
            // Skip the KeyStore registry write: Altana prices that registration at
      // ~23 CELO through its relay, which neither users nor the fee pool
      // should pay. An account-only session enforces the same permissions
      // and expiry; it is only invisible to third-party KeyStore verifiers,
      // and can be registered later if that ever matters.
      register: false,
      feeToken: s.NATIVE_TOKEN,
          });
        }
        if (quote.feeToken?.toLowerCase() !== s.NATIVE_TOKEN.toLowerCase()) {
          throw new Error("Altana did not return a CELO fee quote. Nothing was sent.");
        }
        await sponsorCeloShortfall(quote.fee + quote.value);
      } catch (sponsorError) {
        const msg = sponsorError instanceof Error ? sponsorError.message : String(sponsorError);
        // No business-linked wallet means this isn't the sponsored buyer-wallet path (e.g. supplier payout).
        const notSponsoredPath = /Create and save your Emporos balance before requesting a CELO fee top-up/i.test(msg);
        if (notSponsoredPath) {
          console.warn("[altana] fee sponsorship unavailable:", msg);
        } else {
          // Surface the real pool error (not configured / cap / etc.) instead of a generic "needs CELO" failure.
          throw new Error(msg);
        }
      }
    }
    result = await c.execute({
      wallet: admin,
      signer: admin.signer,
      // Skip the KeyStore registry write: Altana prices that registration at
      // ~23 CELO through its relay, which neither users nor the fee pool
      // should pay. An account-only session enforces the same permissions
      // and expiry; it is only invisible to third-party KeyStore verifiers,
      // and can be registered later if that ever matters.
      register: false,
      feeToken: s.NATIVE_TOKEN,
      calls: [call],
    });
  } catch (error) {
    throw friendly(error);
  }
  if (result.status === "FAILED") throw new Error("The transfer failed. Nothing was sent.");
  if (!result.transactionHash) throw new Error("Sent, but not confirmed yet. Check your balance in a minute before trying again.");
  return result.transactionHash;
}
