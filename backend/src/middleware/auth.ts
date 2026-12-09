import jwt from 'jsonwebtoken';
import type { RequestHandler } from 'express';
import type { PrismaClient } from '@prisma/client';
import type { AppConfig } from '../config/env.js';
import type { Role } from '../types.js';
import { asyncHandler, HttpError } from '../utils/errors.js';

export const COOKIE_NAME = 'sh_token';

export const signToken = (config: AppConfig, user: { id: string; role: Role; tokenVersion?: number }): string =>
  jwt.sign({ role: user.role, tv: user.tokenVersion ?? 0 }, config.jwtSecret, { algorithm: 'HS256', subject: user.id, expiresIn: config.jwtExpiresSeconds });

export const cookieOptions = (config: AppConfig) => ({ httpOnly: true, secure: config.cookieSecure, sameSite: 'strict' as const, path: '/' });

/** Verifies the JWT cookie and loads the CURRENT user (so role changes/deletions take effect immediately). */
export function authenticate(db: PrismaClient, config: AppConfig): RequestHandler {
  return asyncHandler(async (req, _res, next) => {
    const token = req.cookies?.[COOKIE_NAME];
    if (typeof token !== 'string') throw new HttpError(401, 'authentication required', 'UNAUTHENTICATED');
    let payload: jwt.JwtPayload;
    try { payload = jwt.verify(token, config.jwtSecret, { algorithms: ['HS256'] }) as jwt.JwtPayload; }
    catch { throw new HttpError(401, 'invalid or expired session', 'UNAUTHENTICATED'); }
    const user = payload.sub ? await db.user.findUnique({ where: { id: payload.sub }, select: { id: true, name: true, email: true, role: true, tokenVersion: true } }) : null;
    if (!user || (typeof payload.tv === 'number' && payload.tv !== user.tokenVersion)) throw new HttpError(401, 'invalid or expired session', 'UNAUTHENTICATED');
    req.user = { id: user.id, name: user.name, email: user.email, role: user.role }; next();
  });
}

/** Server-side authorization. Frontend route guards are only UX; every protected route goes through this. */
export const requireRole = (...roles: readonly Role[]): RequestHandler => (req, _res, next) => {
  if (!req.user) return next(new HttpError(401, 'authentication required', 'UNAUTHENTICATED'));
  if (!roles.includes(req.user.role)) return next(new HttpError(403, 'insufficient permissions', 'FORBIDDEN'));
  next();
};
