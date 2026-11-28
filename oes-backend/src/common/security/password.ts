import {
  randomBytes,
  scrypt as scryptCallback,
  type ScryptOptions,
  timingSafeEqual,
} from 'node:crypto';

/**
 * Password hashing standard (OWASP Password Storage Cheat Sheet).
 *
 * Uses scrypt from Node's standard library (no native dependency) with OWASP's recommended
 * minimum parameters: N=2^17, r=8, p=1. Hashes are self-describing PHC-style strings,
 * `$scrypt$ln=17,r=8,p=1$<salt>$<hash>`, so parameters can be raised later and `needsRehash`
 * upgrades old hashes at next login. If Argon2id is approved later, add a hasher with the same
 * interface and dispatch on the `$argon2id$` prefix.
 *
 * Policy (NIST SP 800-63B / OWASP ASVS): minimum length below, allow at least 64 characters,
 * allow all printable characters and spaces, no composition rules, check against breached
 * password lists, and never truncate silently.
 */
export const PASSWORD_POLICY = { minLength: 12, maxLength: 128 } as const;

export interface PasswordHasher {
  hash(password: string): Promise<string>;
  verify(password: string, encoded: string): Promise<boolean>;
  needsRehash(encoded: string): boolean;
}

interface ScryptParams {
  readonly logN: number;
  readonly r: number;
  readonly p: number;
}

const KEY_LENGTH = 64;
const SALT_BYTES = 16;
const PREFIX = '$scrypt$';

function derive(password: string, salt: Buffer, params: ScryptParams): Promise<Buffer> {
  const N = 2 ** params.logN;
  const options: ScryptOptions = {
    N,
    r: params.r,
    p: params.p,
    // Node's default 32 MiB cap is below what N=2^17, r=8 needs (128 * N * r bytes).
    maxmem: 256 * N * params.r,
  };
  return new Promise((resolve, reject) => {
    scryptCallback(password.normalize('NFKC'), salt, KEY_LENGTH, options, (error, key) => {
      if (error) reject(error);
      else resolve(key);
    });
  });
}

function parse(encoded: string): { params: ScryptParams; salt: Buffer; hash: Buffer } | null {
  const match = /^\$scrypt\$ln=(\d+),r=(\d+),p=(\d+)\$([A-Za-z0-9_-]+)\$([A-Za-z0-9_-]+)$/.exec(
    encoded,
  );
  if (!match) return null;
  const [, logN, r, p, salt, hash] = match;
  if (!logN || !r || !p || !salt || !hash) return null;
  return {
    params: { logN: Number(logN), r: Number(r), p: Number(p) },
    salt: Buffer.from(salt, 'base64url'),
    hash: Buffer.from(hash, 'base64url'),
  };
}

export class ScryptPasswordHasher implements PasswordHasher {
  private readonly params: ScryptParams;

  constructor(params: Partial<ScryptParams> = {}) {
    this.params = { logN: params.logN ?? 17, r: params.r ?? 8, p: params.p ?? 1 };
  }

  async hash(password: string): Promise<string> {
    if (password.length > PASSWORD_POLICY.maxLength) {
      throw new RangeError('Password exceeds the maximum allowed length');
    }
    const salt = randomBytes(SALT_BYTES);
    const key = await derive(password, salt, this.params);
    const { logN, r, p } = this.params;
    return `${PREFIX}ln=${logN},r=${r},p=${p}$${salt.toString('base64url')}$${key.toString('base64url')}`;
  }

  async verify(password: string, encoded: string): Promise<boolean> {
    const parsed = parse(encoded);
    if (!parsed || password.length > PASSWORD_POLICY.maxLength) return false;
    const key = await derive(password, parsed.salt, parsed.params);
    return key.length === parsed.hash.length && timingSafeEqual(key, parsed.hash);
  }

  needsRehash(encoded: string): boolean {
    const parsed = parse(encoded);
    if (!parsed) return true;
    const { logN, r, p } = parsed.params;
    return logN < this.params.logN || r !== this.params.r || p !== this.params.p;
  }
}
