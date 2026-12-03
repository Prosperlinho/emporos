export class FxConfigurationError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "FxConfigurationError";
  }
}

export function selectLiveFxProvider(wanted: string | undefined, hasApiKey: boolean): "0x" {
  const provider = wanted?.trim().toLowerCase();
  if (provider && provider !== "0x") {
    throw new FxConfigurationError(`FX_PROVIDER "${provider}" is not supported. Set FX_PROVIDER=0x.`);
  }
  if (!hasApiKey) {
    throw new FxConfigurationError(
      "No live USD₮→cNGN route is configured. Add ZEROX_API_KEY in Vercel Environment Variables and redeploy, or top up with cNGN directly.",
    );
  }
  return "0x";
}

export function liveFxProviderConfigured(wanted: string | undefined, hasApiKey: boolean): boolean {
  const provider = wanted?.trim().toLowerCase();
  return (!provider || provider === "0x") && hasApiKey;
}
