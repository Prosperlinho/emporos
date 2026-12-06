export function derP256SignatureToRaw(signature: ArrayBuffer): Uint8Array {
  const der = new Uint8Array(signature);
  if (der.length < 8 || der[0] !== 0x30 || der[1] !== der.length - 2) throw new Error("The passkey returned an invalid signature.");
  let offset = 2;
  const raw = new Uint8Array(64);
  for (const outputOffset of [0, 32]) {
    if (der[offset] !== 0x02) throw new Error("The passkey returned an invalid signature.");
    const length = der[offset + 1]!;
    offset += 2;
    if (!length || offset + length > der.length) throw new Error("The passkey returned an invalid signature.");
    let integer = der.subarray(offset, offset + length);
    offset += length;
    if (integer[0]! & 0x80) throw new Error("The passkey returned an invalid signature.");
    while (integer.length > 32 && integer[0] === 0) integer = integer.subarray(1);
    if (integer.length > 32) throw new Error("The passkey returned an invalid signature.");
    raw.set(integer, outputOffset + 32 - integer.length);
  }
  if (offset !== der.length) throw new Error("The passkey returned an invalid signature.");
  return raw;
}
