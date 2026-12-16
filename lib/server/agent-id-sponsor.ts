import "server-only";
import { createPublicClient, createWalletClient, formatEther, getAddress, http, parseEther, type Address, type Hex } from "viem";
import { privateKeyToAccount } from "viem/accounts";
import { celo } from "viem/chains";
import { isWithinSponsorCap, nativeFeeShortfall } from "../agent-id-sponsor-policy.ts";
import { requireAttribution, sendTagged, PaymentError } from "../chain/tx.ts";
import { db } from "./db.ts";
import { HttpError, type SessionUser } from "./session.ts";
import { getBusiness } from "./repo.ts";

type SponsorConfig = {
  account: ReturnType<typeof privateKeyToAccount>;
  maxWei: bigint;
};

function maxSponsorWei(): bigint {
  // Default covers several CELO mainnet actions (activate + agent ID + a few withdrawals).
  const maxCelo = process.env.AGENT_ID_SPONSOR_MAX_CELO?.trim() || "0.2";
  let maxWei: bigint;
  try {
    maxWei = parseEther(maxCelo);
  } catch {
    throw new HttpError(503, "The CELO fee pool limit is invalid. Check AGENT_ID_SPONSOR_MAX_CELO.");
  }
  if (maxWei <= 0n) throw new HttpError(503, "The CELO fee pool limit must be greater than zero.");
  return maxWei;
}

function sponsorConfig(): SponsorConfig | null {
  const maxWei = maxSponsorWei();
  const rawKey = process.env.AGENT_ID_SPONSOR_PRIVATE_KEY?.trim();
  if (!rawKey) return null;
  if (!/^0x[0-9a-fA-F]{64}$/.test(rawKey)) {
    throw new HttpError(503, "The Agent ID CELO pool key is invalid. Check its Vercel environment variable.");
  }
  return { account: privateKeyToAccount(rawKey as Hex), maxWei };
}

function publicClient() {
  return createPublicClient({
    chain: celo,
    transport: http(process.env.NEXT_PUBLIC_CELO_RPC_URL || undefined),
  });
}

export async function getAgentIdSponsorPool() {
  const rawKey = process.env.AGENT_ID_SPONSOR_PRIVATE_KEY?.trim() ?? "";
  const attribution = process.env.NEXT_PUBLIC_ATTRIBUTION_CODE?.trim() ?? "";
  const config = sponsorConfig();
  const maxWei = config?.maxWei ?? maxSponsorWei();
  if (!config) {
    return {
      configured: false,
      reason: !rawKey
        ? "AGENT_ID_SPONSOR_PRIVATE_KEY is not set."
        : !/^0x[0-9a-fA-F]{64}$/.test(rawKey)
          ? "AGENT_ID_SPONSOR_PRIVATE_KEY is set but invalid (must be 0x + 64 hex chars)."
          : "Pool key could not be loaded.",
      keyPresent: Boolean(rawKey),
      keyFormatValid: /^0x[0-9a-fA-F]{64}$/.test(rawKey),
      attributionConfigured: Boolean(attribution),
      maxPerBusinessCelo: formatEther(maxWei),
    };
  }
  const balanceWei = await publicClient().getBalance({ address: config.account.address });
  return {
    configured: true,
    address: config.account.address,
    balanceWei: balanceWei.toString(),
    balanceCelo: formatEther(balanceWei),
    maxPerBusinessCelo: formatEther(config.maxWei),
    attributionConfigured: Boolean(attribution),
  };
}

function readFeeWei(value: unknown): bigint {
  if (typeof value !== "string" || !/^[1-9][0-9]{0,77}$/.test(value)) {
    throw new HttpError(400, "The CELO fee quote is invalid. Refresh the quote and try again.");
  }
  return BigInt(value);
}

export async function sponsorAgentIdFee(user: SessionUser, input: unknown) {
  const requestedWei = readFeeWei(
    typeof input === "object" && input !== null && "neededWei" in input
      ? (input as { neededWei?: unknown }).neededWei
      : undefined,
  );
  const business = await getBusiness(user);
  if (!business?.id) {
    throw new HttpError(400, "Create and save your Emporos balance before requesting a CELO fee top-up.");
  }
  // The pool may fund any wallet this business legitimately pays from: the
  // passkey Emporos balance, the owner's connected wallet, or the agent
  // wallet. Anything else is refused so the pool can't be drained to
  // arbitrary addresses. Default stays the Emporos balance.
  const requestedRecipient =
    typeof input === "object" && input !== null && "recipient" in input
      ? (input as { recipient?: unknown }).recipient
      : undefined;
  const allowedRecipients = [business.altanaWallet, business.ownerWallet, business.agent?.address]
    .filter((value): value is string => Boolean(value))
    .map((value) => getAddress(value).toLowerCase());
  let recipient: Address;
  if (typeof requestedRecipient === "string" && requestedRecipient) {
    let normalized: string;
    try {
      normalized = getAddress(requestedRecipient).toLowerCase();
    } catch {
      throw new HttpError(400, "The CELO fee recipient is not a valid wallet address.");
    }
    if (!allowedRecipients.includes(normalized)) {
      throw new HttpError(403, "CELO fee sponsorship only covers wallets saved on your Emporos business profile.");
    }
    recipient = getAddress(requestedRecipient) as Address;
  } else if (business.altanaWallet) {
    recipient = getAddress(business.altanaWallet) as Address;
  } else {
    throw new HttpError(400, "Create and save your Emporos balance before requesting a CELO fee top-up.");
  }
  const chain = publicClient();
  const balanceWei = await chain.getBalance({ address: recipient });
  const amountWei = nativeFeeShortfall(requestedWei, balanceWei);
  if (amountWei === 0n) return { funded: false, covered: true, balanceWei: balanceWei.toString() };

  const config = sponsorConfig();
  if (!config) throw new HttpError(503, "The Emporos CELO fee pool is not configured yet. Ask the Emporos admin to configure AGENT_ID_SPONSOR_PRIVATE_KEY.");
  try {
    requireAttribution();
  } catch {
    throw new HttpError(503, "The Celo attribution tag is not configured. No pool transfer was made.");
  }
  if (amountWei > config.maxWei) {
    throw new HttpError(
      409,
      `This top-up request (${formatEther(amountWei)} CELO) is above the per-business pool cap of ${formatEther(config.maxWei)} CELO, so the pool cannot cover it in full. Wallet balance is ${formatEther(balanceWei)} CELO.`,
    );
  }
  const poolBalanceWei = await chain.getBalance({ address: config.account.address });
  if (poolBalanceWei < amountWei) {
    throw new HttpError(
      503,
      `The Emporos CELO fee pool cannot cover this top-up: pool ${config.account.address} holds ${formatEther(poolBalanceWei)} CELO, requested ${formatEther(amountWei)} CELO (wallet balance ${formatEther(balanceWei)} CELO).`,
    );
  }
  const sql = await db();
  const [existing] = await sql`
    select amount_wei, status, transaction_hash, recipient
    from agent_id_sponsor_claims
    where business_id = ${business.id} or user_id = ${user.id}
    limit 1`;
  const existingHash = existing?.transaction_hash ? String(existing.transaction_hash) : "";
  const existingStatus = existing ? String(existing.status) : "";

  // Safety: if a tx hash exists, never auto-retry (it may already be on-chain/pending).
  if (existing && existingStatus !== "confirmed" && existingHash) {
    throw new HttpError(409, `A previous CELO pool transfer needs review and will not be repeated. Check ${existingHash} on Celoscan before doing anything else.`);
  }
  // If a previous attempt failed before broadcast (no tx hash), clear it so the user can retry.
  if (existing && existingStatus !== "confirmed" && !existingHash) {
    await sql`
      update agent_id_sponsor_claims
      set status = 'failed', transaction_hash = null, updated_at = now()
      where business_id = ${business.id} and status <> 'confirmed' and (transaction_hash is null or transaction_hash = '')`;
  }

  const [fresh] = await sql`
    select amount_wei, status, transaction_hash, recipient
    from agent_id_sponsor_claims
    where business_id = ${business.id} or user_id = ${user.id}
    limit 1`;
  const alreadySponsoredWei = fresh && String(fresh.status) === "confirmed" ? BigInt(String(fresh.amount_wei)) : 0n;
  // A business may split its capped allowance across its own saved wallets
  // (Emporos balance, owner wallet, agent wallet); the cap is what protects
  // the pool, not pinning sponsorship to the first recipient.
  if (!isWithinSponsorCap(alreadySponsoredWei, amountWei, config.maxWei)) {
    throw new HttpError(409, `This account's CELO pool allowance is exhausted. The per-business cap is ${formatEther(config.maxWei)} CELO.`);
  }

  // Reserve. Allow: first claim, confirmed top-up for same recipient within cap,
  // or retry of a no-hash failed/pending row (nothing was broadcast).
  const [reserved] = await sql`
    insert into agent_id_sponsor_claims (business_id, user_id, recipient, amount_wei, status)
    values (${business.id}, ${user.id}, ${recipient}, ${amountWei.toString()}, 'pending')
    on conflict (business_id) do update
      set amount_wei = case
            when agent_id_sponsor_claims.status = 'confirmed' then agent_id_sponsor_claims.amount_wei + excluded.amount_wei
            else excluded.amount_wei
          end,
          recipient = excluded.recipient,
          status = 'pending',
          transaction_hash = null,
          updated_at = now()
      where (
          (agent_id_sponsor_claims.status = 'confirmed'
            and agent_id_sponsor_claims.amount_wei + excluded.amount_wei <= ${config.maxWei.toString()}::numeric)
          or (agent_id_sponsor_claims.status <> 'confirmed' and (agent_id_sponsor_claims.transaction_hash is null or agent_id_sponsor_claims.transaction_hash = '')
            and excluded.amount_wei <= ${config.maxWei.toString()}::numeric)
        )
    returning business_id`;
  if (!reserved) {
    throw new HttpError(409, "The CELO pool allowance could not be reserved. If a previous transfer is pending on-chain, check it on Celoscan; otherwise refresh and try again.");
  }

  const signer = createWalletClient({
    account: config.account,
    chain: celo,
    transport: http(process.env.NEXT_PUBLIC_CELO_RPC_URL || undefined),
  });
  let transactionHash: Hex | undefined;
  try {
    transactionHash = await sendTagged(signer, chain, { to: recipient, data: "0x", value: amountWei });
    await sql`
      update agent_id_sponsor_claims
      set status = 'confirmed', transaction_hash = ${transactionHash}, updated_at = now()
      where business_id = ${business.id}`;
    return {
      funded: true,
      covered: true,
      amountWei: amountWei.toString(),
      transactionHash,
      balanceWei: (balanceWei + amountWei).toString(),
    };
  } catch (error) {
    const hash = error instanceof PaymentError ? error.hash : undefined;
    await sql`
      update agent_id_sponsor_claims
      set status = ${hash ? "pending" : "failed"},
          transaction_hash = ${hash ?? null},
          updated_at = now()
      where business_id = ${business.id}`;
    if (hash) {
      throw new HttpError(502, `The CELO transfer was sent but is not confirmed yet (${hash}). Do not retry; check it on Celoscan first.`);
    }
    throw new HttpError(502, "The CELO pool transfer failed. It can be retried safely (no transaction was broadcast).");
  }
}
