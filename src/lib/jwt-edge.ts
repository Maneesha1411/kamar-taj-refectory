export type EdgeRole = "STUDENT" | "STAFF" | "ADMIN";

export interface EdgeAuthPayload {
  userId: number;
  role: EdgeRole;
}

// Decodes a base64url-encoded JWT segment into a raw byte array.
function decodeBase64Url(segment: string): Uint8Array<ArrayBuffer> {
  const padded = segment.replace(/-/g, "+").replace(/_/g, "/");
  const padLength = (4 - (padded.length % 4)) % 4;
  const base64 = padded + "=".repeat(padLength);
  const binary = atob(base64);
  const bytes = new Uint8Array(new ArrayBuffer(binary.length));
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes;
}

// Verifies an HS256 JWT in the Next.js Edge middleware using Web Crypto.
export async function verifyAuthTokenEdge(
  token: string
): Promise<EdgeAuthPayload | null> {
  const secret = process.env.JWT_SECRET;
  if (!secret) {
    return null;
  }

  const parts = token.split(".");
  if (parts.length !== 3) {
    return null;
  }

  const [headerPart, payloadPart, signaturePart] = parts;

  try {
    const encoder = new TextEncoder();
    const key = await crypto.subtle.importKey(
      "raw",
      encoder.encode(secret),
      { name: "HMAC", hash: "SHA-256" },
      false,
      ["verify"]
    );

    const signedData = encoder.encode(`${headerPart}.${payloadPart}`);
    const signatureBytes = decodeBase64Url(signaturePart);
    const isValid = await crypto.subtle.verify(
      "HMAC",
      key,
      signatureBytes,
      signedData
    );

    if (!isValid) {
      return null;
    }

    const payloadJson = new TextDecoder().decode(decodeBase64Url(payloadPart));
    const payload = JSON.parse(payloadJson) as {
      userId?: unknown;
      role?: unknown;
      exp?: unknown;
    };

    if (typeof payload.exp === "number" && payload.exp * 1000 < Date.now()) {
      return null;
    }

    if (
      typeof payload.userId !== "number" ||
      (payload.role !== "STUDENT" &&
        payload.role !== "STAFF" &&
        payload.role !== "ADMIN")
    ) {
      return null;
    }

    return { userId: payload.userId, role: payload.role };
  } catch {
    return null;
  }
}
