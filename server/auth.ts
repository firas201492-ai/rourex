import crypto from 'node:crypto';
import type { Request, Response, NextFunction } from 'express';
import type { DatabaseSync } from 'node:sqlite';
import type { AuthUser, UserRole } from '../src/core/types';

const SESSION_SECRET: Buffer = process.env.SESSION_SECRET
  ? Buffer.from(process.env.SESSION_SECRET, 'utf8')
  : crypto.randomBytes(32);

const TOKEN_TTL_MS = 12 * 60 * 60 * 1000; // 12 hours

interface RateBucket {
  count: number;
  resetAt: number;
}

const loginAttempts = new Map<string, RateBucket>();

export function checkLoginRateLimit(ip: string): boolean {
  const now = Date.now();
  const bucket = loginAttempts.get(ip);
  if (!bucket || now > bucket.resetAt) {
    loginAttempts.set(ip, { count: 1, resetAt: now + 15 * 60 * 1000 });
    return true;
  }
  if (bucket.count >= 15) {
    return false;
  }
  bucket.count += 1;
  return true;
}

const portalAccessAttempts = new Map<string, RateBucket>();

export function checkPortalRateLimit(ip: string): boolean {
  const now = Date.now();
  const bucket = portalAccessAttempts.get(ip);
  if (!bucket || now > bucket.resetAt) {
    portalAccessAttempts.set(ip, { count: 1, resetAt: now + 15 * 60 * 1000 });
    return true;
  }
  if (bucket.count >= 60) {
    return false;
  }
  bucket.count += 1;
  return true;
}

export function clearLoginRateLimit(ip: string): void {
  loginAttempts.delete(ip);
}

export function hashPassword(password: string): string {
  const salt = crypto.randomBytes(16).toString('hex');
  const derived = crypto.scryptSync(password, salt, 64).toString('hex');
  return `${salt}:${derived}`;
}

export function verifyPasswordHash(password: string, stored: string): boolean {
  const parts = stored.split(':');
  if (parts.length !== 2) return false;
  const [salt, hashHex] = parts;
  if (!salt || !hashHex) return false;
  const expected = Buffer.from(hashHex, 'hex');
  const actual = crypto.scryptSync(password, salt, 64);
  if (expected.length !== actual.length) return false;
  return crypto.timingSafeEqual(expected, actual);
}

export interface SessionPayload extends AuthUser {
  tokenVersion: number;
  issuedAt: number;
  expiresAt: number;
  nonce: string;
}

export interface AuthenticatedRequest extends Request {
  authUser?: AuthUser;
}

export const DEFAULT_ADMIN_USER: AuthUser = {
  userId: 0,
  username: 'admin',
  fullName: 'المدير العام',
  role: 'ADMIN',
  tokenVersion: 1,
};

export function createSessionToken(user: AuthUser = DEFAULT_ADMIN_USER): string {
  const now = Date.now();
  const payload: SessionPayload = {
    userId: user.userId,
    username: user.username,
    fullName: user.fullName,
    role: user.role,
    tokenVersion: typeof user.tokenVersion === 'number' ? user.tokenVersion : 1,
    issuedAt: now,
    expiresAt: now + TOKEN_TTL_MS,
    nonce: crypto.randomBytes(12).toString('hex'),
  };
  const encoded = Buffer.from(JSON.stringify(payload), 'utf8').toString('base64url');
  const sig = crypto.createHmac('sha256', SESSION_SECRET).update(encoded).digest('base64url');
  return `${encoded}.${sig}`;
}

export function verifySessionToken(token: string): SessionPayload | null {
  const parts = token.split('.');
  if (parts.length !== 2) return null;
  const [encoded, sig] = parts;
  if (!encoded || !sig) return null;

  const expectedSig = crypto.createHmac('sha256', SESSION_SECRET).update(encoded).digest('base64url');
  const a = Buffer.from(sig, 'utf8');
  const b = Buffer.from(expectedSig, 'utf8');
  if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) {
    return null;
  }

  try {
    const parsed = JSON.parse(Buffer.from(encoded, 'base64url').toString('utf8')) as SessionPayload;
    if (!parsed || typeof parsed.expiresAt !== 'number' || Date.now() > parsed.expiresAt) {
      return null;
    }
    return {
      ...parsed,
      userId: typeof parsed.userId === 'number' ? parsed.userId : 0,
      username: parsed.username || 'admin',
      fullName: parsed.fullName || 'المدير العام',
      role: parsed.role || 'ADMIN',
      tokenVersion: typeof parsed.tokenVersion === 'number' ? parsed.tokenVersion : 1,
    };
  } catch {
    return null;
  }
}

export interface CustomerSessionPayload {
  kind: 'CUSTOMER_PORTAL';
  customerId: number;
  portalVersion: number;
  issuedAt: number;
  expiresAt: number;
  nonce: string;
}

export function createCustomerSessionToken(customerId: number, portalVersion = 1): string {
  const now = Date.now();
  const payload: CustomerSessionPayload = {
    kind: 'CUSTOMER_PORTAL',
    customerId,
    portalVersion,
    issuedAt: now,
    expiresAt: now + TOKEN_TTL_MS,
    nonce: crypto.randomBytes(12).toString('hex'),
  };
  const encoded = Buffer.from(JSON.stringify(payload), 'utf8').toString('base64url');
  const sig = crypto.createHmac('sha256', SESSION_SECRET).update(encoded).digest('base64url');
  return `${encoded}.${sig}`;
}

export const CUSTOMER_DEVICE_COOKIE_NAME = 'hawana_customer_device';
const CUSTOMER_DEVICE_TTL_MS = 30 * 24 * 60 * 60 * 1000; // 30 days

export interface CustomerDeviceTokenPayload {
  kind: 'CUSTOMER_DEVICE';
  customerId: number;
  portalVersion: number;
  issuedAt: number;
  expiresAt: number;
  nonce: string;
}

export function createCustomerDeviceCookieToken(customerId: number, portalVersion = 1): string {
  const now = Date.now();
  const payload: CustomerDeviceTokenPayload = {
    kind: 'CUSTOMER_DEVICE',
    customerId,
    portalVersion,
    issuedAt: now,
    expiresAt: now + CUSTOMER_DEVICE_TTL_MS,
    nonce: crypto.randomBytes(12).toString('hex'),
  };
  const encoded = Buffer.from(JSON.stringify(payload), 'utf8').toString('base64url');
  const sig = crypto.createHmac('sha256', SESSION_SECRET).update(encoded).digest('base64url');
  return `${encoded}.${sig}`;
}

export function verifyCustomerDeviceCookieToken(token: string): CustomerDeviceTokenPayload | null {
  const parts = token.split('.');
  if (parts.length !== 2) return null;
  const [encoded, sig] = parts;
  if (!encoded || !sig) return null;

  const expectedSig = crypto.createHmac('sha256', SESSION_SECRET).update(encoded).digest('base64url');
  const a = Buffer.from(sig, 'utf8');
  const b = Buffer.from(expectedSig, 'utf8');
  if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) {
    return null;
  }

  try {
    const parsed = JSON.parse(Buffer.from(encoded, 'base64url').toString('utf8')) as CustomerDeviceTokenPayload;
    if (
      !parsed ||
      parsed.kind !== 'CUSTOMER_DEVICE' ||
      typeof parsed.customerId !== 'number' ||
      parsed.customerId <= 0 ||
      typeof parsed.expiresAt !== 'number' ||
      Date.now() > parsed.expiresAt
    ) {
      return null;
    }
    return {
      ...parsed,
      portalVersion: typeof parsed.portalVersion === 'number' ? parsed.portalVersion : 1,
    };
  } catch {
    return null;
  }
}

export function readCookieFromRequest(req: Request, name: string): string | null {
  const header = req.headers.cookie;
  if (!header) return null;
  const parts = header.split(';');
  for (const part of parts) {
    const eqIdx = part.indexOf('=');
    if (eqIdx <= 0) continue;
    const key = part.slice(0, eqIdx).trim();
    if (key === name) {
      try {
        return decodeURIComponent(part.slice(eqIdx + 1).trim());
      } catch {
        return part.slice(eqIdx + 1).trim();
      }
    }
  }
  return null;
}

export function verifyCustomerSessionToken(token: string): CustomerSessionPayload | null {
  const parts = token.split('.');
  if (parts.length !== 2) return null;
  const [encoded, sig] = parts;
  if (!encoded || !sig) return null;

  const expectedSig = crypto.createHmac('sha256', SESSION_SECRET).update(encoded).digest('base64url');
  const a = Buffer.from(sig, 'utf8');
  const b = Buffer.from(expectedSig, 'utf8');
  if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) {
    return null;
  }

  try {
    const parsed = JSON.parse(Buffer.from(encoded, 'base64url').toString('utf8')) as CustomerSessionPayload;
    if (
      !parsed ||
      parsed.kind !== 'CUSTOMER_PORTAL' ||
      typeof parsed.customerId !== 'number' ||
      parsed.customerId <= 0 ||
      typeof parsed.expiresAt !== 'number' ||
      Date.now() > parsed.expiresAt
    ) {
      return null;
    }
    return {
      ...parsed,
      portalVersion: typeof parsed.portalVersion === 'number' ? parsed.portalVersion : 1,
    };
  } catch {
    return null;
  }
}

export function getAuthStatus(db: DatabaseSync): {
  configured: boolean;
  mode: 'env' | 'claimed' | 'unclaimed';
  companyName: string;
  brandTitle: string;
  companySlogan: string;
  logoDataUrl: string | null;
} {
  const rows = db
    .prepare(
      "SELECT key, value FROM app_settings WHERE key IN ('company_name', 'brand_title', 'company_slogan', 'logo_data_url', 'admin_passcode_hash')"
    )
    .all() as Array<{ key: string; value: string }>;
  const settingsMap = new Map<string, string>();
  for (const r of rows) {
    settingsMap.set(String(r.key), String(r.value));
  }

  const companyName = settingsMap.get('company_name') || 'هوانا للسياحة والسفر';
  const brandTitle = settingsMap.get('brand_title') || 'ميزان للسياحة والمحاسبة';
  const companySlogan = settingsMap.get('company_slogan') || '';
  const logoDataUrl = settingsMap.get('logo_data_url') || null;

  if (settingsMap.get('admin_passcode_hash')) {
    return { configured: true, mode: 'claimed', companyName, brandTitle, companySlogan, logoDataUrl };
  }

  return { configured: false, mode: 'unclaimed', companyName, brandTitle, companySlogan, logoDataUrl };
}

export function createRequireAuthMiddleware(getDb: () => DatabaseSync) {
  return (req: AuthenticatedRequest, res: Response, next: NextFunction): void => {
    const authHeader = req.headers.authorization;
    if (!authHeader || !authHeader.startsWith('Bearer ')) {
      res.status(401).json({ error: 'يرجى تسجيل الدخول للوصول إلى البيانات المحاسبية' });
      return;
    }
    const token = authHeader.slice(7).trim();
    const session = verifySessionToken(token);
    if (!session) {
      res.status(401).json({ error: 'انتهت صلاحية الجلسة أو رمز التحقق غير صالح' });
      return;
    }

    const db = getDb();
    if (session.userId > 0) {
      const userRow = db
        .prepare('SELECT id, username, full_name, role, is_active, token_version FROM users WHERE id = ?')
        .get(session.userId) as
        | {
            id: number;
            username: string;
            full_name: string;
            role: UserRole;
            is_active: number;
            token_version: number;
          }
        | undefined;
      if (!userRow || !userRow.is_active) {
        res.status(401).json({ error: 'تم تعطيل هذا الحساب أو إزالته — يرجى مراجعة الإدارة' });
        return;
      }
      const dbTokenVersion = Number(userRow.token_version ?? 1);
      if (dbTokenVersion !== session.tokenVersion) {
        res.status(401).json({ error: 'انتهت صلاحية هذه الجلسة بعد تحديث بيانات الحساب أو كلمة المرور' });
        return;
      }
      req.authUser = {
        userId: Number(userRow.id),
        username: String(userRow.username),
        fullName: String(userRow.full_name),
        role: String(userRow.role) as UserRole,
        tokenVersion: dbTokenVersion,
      };
      next();
      return;
    }

    const adminVerRow = db
      .prepare("SELECT value FROM app_settings WHERE key = 'admin_token_version'")
      .get() as { value?: string } | undefined;
    const currentAdminVer = Number(adminVerRow?.value || '1') || 1;
    if (currentAdminVer !== session.tokenVersion) {
      res.status(401).json({ error: 'تم تغيير كلمة مرور الإدارة — يرجى إعادة تسجيل الدخول' });
      return;
    }

    req.authUser = {
      userId: 0,
      username: session.username,
      fullName: session.fullName,
      role: 'ADMIN',
      tokenVersion: currentAdminVer,
    };
    next();
  };
}

export function requireAuth(req: AuthenticatedRequest, res: Response, next: NextFunction): void {
  const authHeader = req.headers.authorization;
  if (!authHeader || !authHeader.startsWith('Bearer ')) {
    res.status(401).json({ error: 'يرجى تسجيل الدخول للوصول إلى البيانات المحاسبية' });
    return;
  }
  const token = authHeader.slice(7).trim();
  const session = verifySessionToken(token);
  if (!session) {
    res.status(401).json({ error: 'انتهت صلاحية الجلسة أو رمز التحقق غير صالح' });
    return;
  }
  req.authUser = {
    userId: session.userId,
    username: session.username,
    fullName: session.fullName,
    role: session.role,
    tokenVersion: session.tokenVersion,
  };
  next();
}

export function requireRole(...allowedRoles: UserRole[]) {
  return (req: AuthenticatedRequest, res: Response, next: NextFunction): void => {
    const role = req.authUser?.role;
    if (!role || !allowedRoles.includes(role)) {
      res.status(403).json({ error: 'ليست لديك صلاحية تنفيذ هذا الإجراء وفق دورك الوظيفي' });
      return;
    }
    next();
  };
}
