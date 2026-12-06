export function nativeFeeShortfall(requiredWei: bigint, balanceWei: bigint): bigint {
  if (requiredWei < 0n || balanceWei < 0n) throw new RangeError("Fee amounts cannot be negative.");
  return requiredWei > balanceWei ? requiredWei - balanceWei : 0n;
}

export function isWithinSponsorCap(alreadySponsoredWei: bigint, requestedWei: bigint, capWei: bigint): boolean {
  if (alreadySponsoredWei < 0n || requestedWei < 0n || capWei < 0n) {
    throw new RangeError("Sponsorship amounts cannot be negative.");
  }
  return alreadySponsoredWei + requestedWei <= capWei;
}
