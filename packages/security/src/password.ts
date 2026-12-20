import { hash, verify } from "@node-rs/argon2";
import { AppError } from "@ocean/shared";

/** OWASP-recommended Argon2id parameters (m=19 MiB, t=2, p=1). */
const PARAMS = { algorithm: 2 /* Algorithm.Argon2id (const enum) */, memoryCost: 19456, timeCost: 2, parallelism: 1 } as const;

export async function hashPassword(password: string): Promise<string> {
  assertPasswordPolicy(password);
  return hash(password, PARAMS);
}

export async function verifyPassword(stored: string, password: string): Promise<boolean> {
  try {
    return await verify(stored, password);
  } catch {
    return false;
  }
}

/** A precomputed hash used to keep timing similar when the user does not exist. */
let dummy: string | null = null;
export async function dummyVerify(password: string): Promise<void> {
  dummy ??= await hash("ocean-delivery-dummy-password", PARAMS);
  await verifyPassword(dummy, password);
}

export function assertPasswordPolicy(password: string): void {
  if (password.length < 12) throw new AppError("weak_password", "Password must be at least 12 characters long.", 422);
  if (password.length > 256) throw new AppError("weak_password", "Password is too long.", 422);
  const classes = [/[a-z]/, /[A-Z]/, /\d/, /[^A-Za-z0-9]/].filter((r) => r.test(password)).length;
  if (classes < 3) throw new AppError("weak_password", "Use at least three of: lowercase, uppercase, digits, symbols.", 422);
}
