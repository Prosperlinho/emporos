import { NextResponse } from "next/server";
import { ATTRIBUTION_CODE, CELO_CHAIN_ID, CNGN_ADDRESS, IDENTITY_REGISTRY, USDT_ADDRESS } from "@/lib/chain/config.ts";
import { ESCROW_ADDRESS } from "@/lib/escrow/index.ts";
import { llmConfigured } from "@/lib/llm.ts";
import { liveFxProviderConfigured } from "@/lib/fx/config.ts";
import { dbConfigured } from "@/lib/server/db.ts";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** GET /api/status: which features are switched on, and the public contracts in use. No secrets. */
export async function GET() {
  return NextResponse.json({
    chainId: CELO_CHAIN_ID,
    contracts: { cNGN: CNGN_ADDRESS, USDT: USDT_ADDRESS, escrow: ESCROW_ADDRESS, identityRegistry: IDENTITY_REGISTRY },
    attributionCode: ATTRIBUTION_CODE,
    features: {
      accounts: dbConfigured,
      payOnDelivery: Boolean(ESCROW_ADDRESS),
      livePayments: Boolean(ATTRIBUTION_CODE && CNGN_ADDRESS),
      aiParsing: llmConfigured(),
      emailSignIn: Boolean(process.env.RESEND_API_KEY),
      swaps: liveFxProviderConfigured(process.env.FX_PROVIDER, Boolean(process.env.ZEROX_API_KEY)),
    },
  });
}
