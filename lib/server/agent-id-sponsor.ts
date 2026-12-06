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
  const maxCelo = process.env.AGENT_ID_SPONSOR_MAX_CELO?.trim() || "0.05";
  let maxWei: bigint;
  try {
    maxWei = parseEther(maxCelo);
  } catch {
    throw new HttpError(503, "The Agent ID CELO pool limit is invalid. Check AGENT_ID_SPONSOR_MAX_CELO.");
  }
  if (maxWei <= 0n) throw new HttpError(503, "The Agent ID CELO pool limit must be greater than zero.");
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
  const config = sponsorConfig();
  const maxWei = config?.maxWei ?? maxSponsorWei();
  if (!config) {
    return {
      configured: false,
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
  if (!business?.id || !business.altanaWallet) {
    throw new HttpError(400, "Create and save your Emporos balance before requesting a CELO fee top-up.");
  }
  const recipient = getAddress(business.altanaWallet) as Address;
  const chain = publicClient();
  const balanceWei = await chain.getBalance({ address: recipient });
  const amountWei = nativeFeeShortfall(requestedWei, balanceWei);
  if (amountWei === 0n) return { funded: false, covered: true, balanceWei: balanceWei.toString() };

  const config = sponsorConfig();
  if (!config) throw new HttpError(503, "The Emporos CELO fee pool is not configured yet.");
  try {
    requireAttribution();
  } catch {
    throw new HttpError(503, "The Celo attribution tag is not configured. No pool transfer was made.");
  }
  const sql = await db();
  const [existing] = await sql`
    select amount_wei, status, transaction_hash, recipient
    from agent_id_sponsor_claims
    where business_id = ${business.id} or user_id = ${user.id}
    limit 1`;
  const alreadySponsoredWei = existing ? BigInt(String(existing.amount_wei)) : 0n;
  if (existing && existing.status !== "confirmed") {
    const tx = existing.transaction_hash ? ` Check ${existing.transaction_hash} on Celoscan before doing anything else.` : "";
    throw new HttpError(409, `A previous CELO pool transfer needs review and will not be repeated.${tx}`);
  }
  if (existing && String(existing.recipient).toLowerCase() !== recipient.toLowerCase()) {
    throw new HttpError(409, "This business has already used its CELO pool allowance for a different wallet.");
  }
  if (!isWithinSponsorCap(alreadySponsoredWei, amountWei, config.maxWei)) {
    throw new HttpError(409, `This account's CELO pool allowance is exhausted. The per-business cap is ${formatEther(config.maxWei)} CELO.`);
  }

  const [reserved] = await sql`
    insert into agent_id_sponsor_claims (business_id, user_id, recipient, amount_wei, status)
    values (${business.id}, ${user.id}, ${recipient}, ${amountWei.toString()}, 'pending')
    on conflict (business_id) do update
      set amount_wei = agent_id_sponsor_claims.amount_wei + excluded.amount_wei,
          status = 'pending',
          transaction_hash = null,
          updated_at = now()
      where agent_id_sponsor_claims.status = 'confirmed'
        and agent_id_sponsor_claims.recipient = excluded.recipient
        and agent_id_sponsor_claims.amount_wei + excluded.amount_wei <= ${config.maxWei.toString()}::numeric
    returning business_id`;
  if (!reserved) {
    throw new HttpError(409, "The CELO pool allowance was already claimed or reached its cap. Refresh the page and check the wallet balance.");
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
    throw new HttpError(502, "The CELO pool transfer failed. It has been locked against automatic retry for safety; contact the Emporos admin.");
  }
}
