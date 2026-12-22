/**
 * Реєстрація, вхід, відновлення пароля, профіль користувача.
 */
import { publicErrorMessage } from '../lib/common.js';
import express from 'express';
import crypto from 'node:crypto';
import {
  frontendUrl,
  jwtSecret,
  resetTokenTtlMinutes,
  registrationCodeTtlMinutes,
  emailRegex,
  debugPasswordResetEnabled,
  debugRegistrationCodeEnabled,
} from '../lib/config.js';
import {
  normalizeEmail,
  normalizePhone,
  isLikelyEmail,
  isLikelyPhone,
  hashResetToken,
  createNumericCode,
  jsonSafe,
} from '../lib/common.js';
import {
  signToken,
  hashPassword,
  verifyPassword,
  setSessionCookies,
  clearSessionCookies,
  ensureSessionCsrfCookie,
  requireCsrf,
  toAuthPayload,
} from '../lib/security.js';
import {
  loginRateLimiter,
  registerRateLimiter,
  registerTargetRateLimiter,
  registerVerifyRateLimiter,
  registerVerifyTargetRateLimiter,
  forgotPasswordRateLimiter,
  forgotPasswordTargetRateLimiter,
  resetPasswordRateLimiter,
} from '../lib/rate-limit.js';
import { isMailConfigured, sendPasswordResetEmail, sendRegistrationCodeEmail } from '../lib/mailer.js';

/**
 * Надсилає посилання для скидання пароля на email акаунта (і для запиту за email, і за телефоном —
 * SMS-провайдера немає, тому код на телефон не відправляється). Ніколи не логує токен у production.
 */
const PASSWORD_MIN_LENGTH = 8;
const PASSWORD_MAX_LENGTH = 128;

function validateNewPassword(password) {
  if (password.length < PASSWORD_MIN_LENGTH) return `Пароль має містити мінімум ${PASSWORD_MIN_LENGTH} символів`;
  if (password.length > PASSWORD_MAX_LENGTH) return `Пароль не може бути довшим за ${PASSWORD_MAX_LENGTH} символів`;
  return null;
}

async function deliverPasswordResetInstructions({ email, resetUrl }) {
  if (isMailConfigured()) {
    await sendPasswordResetEmail({ to: email, resetUrl, ttlMinutes: resetTokenTtlMinutes });
    return;
  }

  if (debugPasswordResetEnabled) {
    console.log(`[auth] SMTP не налаштовано (ENABLE_DEBUG_RESET=true). Посилання для ${email}: ${resetUrl}`);
    return;
  }
  console.error('[auth] Лист для скидання пароля НЕ надіслано: не налаштовано SMTP_HOST / SMTP_USER / SMTP_PASS');
}

const REGISTRATION_CODE_MAX_ATTEMPTS = 5;

async function deliverRegistrationCode({ email, code }) {
  if (isMailConfigured()) {
    await sendRegistrationCodeEmail({ to: email, code, ttlMinutes: registrationCodeTtlMinutes });
    return;
  }

  if (debugRegistrationCodeEnabled) {
    console.log(`[auth] SMTP не налаштовано (ENABLE_DEBUG_REGISTER=true). Код підтвердження для ${email}: ${code}`);
    return;
  }
  console.error('[auth] Код підтвердження НЕ надіслано: не налаштовано SMTP_HOST / SMTP_USER / SMTP_PASS');
}

let dummyPasswordHashPromise = null;
function getDummyPasswordHash() {
  if (!dummyPasswordHashPromise) dummyPasswordHashPromise = hashPassword(crypto.randomUUID());
  return dummyPasswordHashPromise;
}

export function createAuthRouter({ prisma, requireAuth, optionalAuth }) {
  const router = express.Router();

  async function issuePasswordResetToken(userId) {
    const now = new Date();
    const expiresAt = new Date(now.getTime() + resetTokenTtlMinutes * 60 * 1000);

    for (let attempt = 0; attempt < 5; attempt += 1) {
      // 256 біт ентропії: перебір неможливий (короткі цифрові коди тут не використовуються)
      const rawToken = crypto.randomBytes(32).toString('hex');
      const tokenHash = hashResetToken(rawToken);

      try {
        await prisma.$transaction([
          prisma.passwordResetToken.updateMany({
            where: { user_id: userId, used_at: null },
            data: { used_at: now },
          }),
          prisma.passwordResetToken.create({
            data: {
              user_id: userId,
              token_hash: tokenHash,
              expires_at: expiresAt,
            },
          }),
        ]);

        return { rawToken, expiresAt };
      } catch (error) {
        if (error?.code === 'P2002') continue;
        throw error;
      }
    }

    throw new Error('Failed to generate password reset token');
  }

  // Крок 1: перевіряємо дані, зберігаємо їх як "в очікуванні" і надсилаємо код на email.
  // Акаунт (users/profiles) ще не створюється — лише після /api/auth/register/verify.
  router.post('/api/auth/register', registerRateLimiter, registerTargetRateLimiter, async (req, res) => {
    try {
      if (!jwtSecret) return res.status(500).json({ error: 'JWT_SECRET is not configured' });

      const firstName = String(req.body?.firstName || '').trim();
      const lastName = String(req.body?.lastName || '').trim();
      const email = normalizeEmail(req.body?.email);
      const phone = normalizePhone(req.body?.phone);
      const password = String(req.body?.password || '');

      if (!firstName || !lastName || !email || !phone || !password) {
        return res.status(400).json({ error: 'firstName, lastName, email, phone and password are required' });
      }

      const passwordError = validateNewPassword(password);
      if (passwordError) return res.status(400).json({ error: passwordError });

      const existingUser = await prisma.user.findUnique({ where: { email } });
      if (existingUser) {
        return res.status(409).json({ error: 'Схоже, такий акаунт вже існує. Спробуйте увійти або відновити пароль.' });
      }

      const existingPhone = await prisma.profile.findFirst({
        where: { phone },
        select: { user_id: true },
      });
      if (existingPhone) {
        return res.status(409).json({ error: 'Схоже, акаунт із цим номером телефону вже існує. Спробуйте увійти або відновити пароль.' });
      }

      const code = createNumericCode(6);
      const codeHash = hashResetToken(code);
      const expiresAt = new Date(Date.now() + registrationCodeTtlMinutes * 60 * 1000);
      const passwordHash = await hashPassword(password);

      // upsert: повторний виклик з тим самим email (напр. "надіслати код ще раз") оновлює дані й код
      await prisma.pendingRegistration.upsert({
        where: { email },
        create: {
          email,
          phone,
          first_name: firstName,
          last_name: lastName,
          password_hash: passwordHash,
          code_hash: codeHash,
          expires_at: expiresAt,
        },
        update: {
          phone,
          first_name: firstName,
          last_name: lastName,
          password_hash: passwordHash,
          code_hash: codeHash,
          attempts: 0,
          expires_at: expiresAt,
        },
      });

      deliverRegistrationCode({ email, code }).catch((error) => {
        console.error('[auth] Не вдалося надіслати код підтвердження:', error?.message || error);
      });

      const debug = debugRegistrationCodeEnabled ? { code, expiresAt: expiresAt.toISOString() } : null;

      return res.json({
        ok: true,
        email,
        ttlMinutes: registrationCodeTtlMinutes,
        message: `Код підтвердження надіслано на ${email}. Введіть його протягом ${registrationCodeTtlMinutes} хв.`,
        debug,
      });
    } catch (error) {
      console.error('[server] register error:', error);
      return res.status(500).json({ error: publicErrorMessage(error, 'Failed to register user') });
    }
  });

  // Крок 2: підтвердження коду — лише тут створюється реальний акаунт.
  router.post('/api/auth/register/verify', registerVerifyRateLimiter, registerVerifyTargetRateLimiter, async (req, res) => {
    try {
      if (!jwtSecret) return res.status(500).json({ error: 'JWT_SECRET is not configured' });

      const email = normalizeEmail(req.body?.email);
      const code = String(req.body?.code || '').trim();
      if (!email || !code) return res.status(400).json({ error: 'Email і код обов’язкові' });

      const pending = await prisma.pendingRegistration.findUnique({ where: { email } });
      if (!pending) {
        return res.status(400).json({ error: 'Код не знайдено або реєстрацію не розпочато. Зареєструйтесь ще раз.' });
      }

      if (new Date(pending.expires_at).getTime() <= Date.now()) {
        await prisma.pendingRegistration.delete({ where: { email } }).catch(() => {});
        return res.status(400).json({ error: 'Код прострочено. Зареєструйтесь ще раз.' });
      }

      if (pending.attempts >= REGISTRATION_CODE_MAX_ATTEMPTS) {
        await prisma.pendingRegistration.delete({ where: { email } }).catch(() => {});
        return res.status(429).json({ error: 'Забагато невдалих спроб. Зареєструйтесь ще раз.' });
      }

      const codeHash = hashResetToken(code);
      const providedHashBuffer = Buffer.from(codeHash);
      const storedHashBuffer = Buffer.from(pending.code_hash);
      const codeMatches = providedHashBuffer.length === storedHashBuffer.length
        && crypto.timingSafeEqual(providedHashBuffer, storedHashBuffer);

      if (!codeMatches) {
        await prisma.pendingRegistration.update({ where: { email }, data: { attempts: { increment: 1 } } });
        return res.status(400).json({ error: 'Невірний код' });
      }

      let user;
      try {
        user = await prisma.user.create({
          data: {
            id: crypto.randomUUID(),
            email: pending.email,
            password_hash: pending.password_hash,
            is_admin: false,
            profile: {
              create: {
                first_name: pending.first_name,
                last_name: pending.last_name,
                phone: pending.phone || null,
              },
            },
          },
          include: { profile: true },
        });
      } catch (error) {
        // гонка: хтось встиг зареєструватися з цим email/телефоном, поки код очікував підтвердження
        if (error?.code === 'P2002') {
          await prisma.pendingRegistration.delete({ where: { email } }).catch(() => {});
          return res.status(409).json({ error: 'Схоже, такий акаунт вже існує. Спробуйте увійти або відновити пароль.' });
        }
        throw error;
      }

      await prisma.pendingRegistration.delete({ where: { email } }).catch(() => {});

      const token = await signToken({
        sub: user.id,
        email: user.email,
        isAdmin: false,
        tokenVersion: user.token_version,
        exp: Math.floor(Date.now() / 1000) + 60 * 60 * 24 * 30,
      });

      setSessionCookies(res, token);
      return res.json(toAuthPayload(user));
    } catch (error) {
      console.error('[server] register verify error:', error);
      return res.status(500).json({ error: publicErrorMessage(error, 'Failed to verify registration code') });
    }
  });

  router.post('/api/auth/login', loginRateLimiter, async (req, res) => {
    try {
      if (!jwtSecret) return res.status(500).json({ error: 'JWT_SECRET is not configured' });

      const phone = normalizePhone(req.body?.phone);
      const password = String(req.body?.password || '');
      if (!phone || !password) return res.status(400).json({ error: 'phone and password are required' });

      const profile = await prisma.profile.findFirst({
        where: { phone },
        include: { user: true },
      });

      // Перевірка пароля виконується завжди (для відсутнього акаунта — проти фіктивного хешу),
      // щоб час відповіді не розкривав, чи існує такий телефон
      const tooLong = password.length > PASSWORD_MAX_LENGTH;
      const hashToCheck = profile?.user?.password_hash || await getDummyPasswordHash();
      const passwordOk = !tooLong && await verifyPassword(password, hashToCheck);
      if (!profile?.user || !passwordOk) {
        return res.status(401).json({ error: 'Invalid phone or password' });
      }

      const token = await signToken({
        sub: profile.user.id,
        email: profile.user.email,
        isAdmin: profile.user.is_admin === true,
        tokenVersion: profile.user.token_version,
        exp: Math.floor(Date.now() / 1000) + 60 * 60 * 24 * 30,
      });

      setSessionCookies(res, token);
      return res.json(
        toAuthPayload({
          ...profile.user,
          profile: {
            first_name: profile.first_name,
            last_name: profile.last_name,
            phone: profile.phone,
          },
        }),
      );
    } catch (error) {
      console.error('[server] login error:', error);
      return res.status(500).json({ error: publicErrorMessage(error, 'Failed to sign in') });
    }
  });

  router.post('/api/auth/forgot-password', forgotPasswordRateLimiter, forgotPasswordTargetRateLimiter, async (req, res) => {
    try {
      const identifier = String(req.body?.identifier || req.body?.email || req.body?.phone || '').trim();
      if (!identifier) {
        return res.status(400).json({ error: 'Email or phone is required' });
      }

      let channel = null;
      let user = null;

      if (isLikelyEmail(identifier)) {
        const email = normalizeEmail(identifier);
        channel = 'email';
        user = await prisma.user.findUnique({
          where: { email },
          select: { id: true, email: true },
        });
      } else if (isLikelyPhone(identifier)) {
        const phone = normalizePhone(identifier);
        channel = 'phone';
        const profile = await prisma.profile.findFirst({
          where: { phone },
          include: { user: { select: { id: true, email: true } } },
        });
        user = profile?.user || null;
      } else {
        return res.status(400).json({ error: 'Enter a valid email or phone number' });
      }

      let debug = null;
      if (user) {
        const { rawToken, expiresAt } = await issuePasswordResetToken(user.id);
        const resetUrl = `${frontendUrl}/reset-password?token=${encodeURIComponent(rawToken)}`;

        // Не чекаємо SMTP, щоб час відповіді не видавав, чи існує такий акаунт
        deliverPasswordResetInstructions({ email: user.email, resetUrl }).catch((error) => {
          console.error('[auth] Не вдалося надіслати лист для скидання пароля:', error?.message || error);
        });

        if (debugPasswordResetEnabled) {
          debug = {
            token: rawToken,
            resetUrl,
            expiresAt: expiresAt.toISOString(),
          };
        }
      }

      return res.json({
        ok: true,
        channel,
        message: 'Якщо такий акаунт існує, на його email надіслано інструкцію для скидання пароля.',
        debug,
      });
    } catch (error) {
      console.error('[server] forgot-password error:', error);
      return res.status(500).json({ error: publicErrorMessage(error, 'Failed to request password reset') });
    }
  });

  router.get('/api/auth/reset-password/validate', resetPasswordRateLimiter, async (req, res) => {
    try {
      const token = String(req.query.token || '').trim();
      if (!token) return res.status(400).json({ valid: false, error: 'Token is required' });

      const tokenHash = hashResetToken(token);
      const resetToken = await prisma.passwordResetToken.findUnique({
        where: { token_hash: tokenHash },
        select: { id: true, used_at: true, expires_at: true },
      });

      if (!resetToken) return res.status(400).json({ valid: false, error: 'Invalid token' });
      if (resetToken.used_at) return res.status(400).json({ valid: false, error: 'Token already used' });
      if (new Date(resetToken.expires_at).getTime() <= Date.now()) {
        return res.status(400).json({ valid: false, error: 'Token expired' });
      }

      return res.json({ valid: true });
    } catch (error) {
      console.error('[server] reset-password validate error:', error);
      return res.status(500).json({ valid: false, error: publicErrorMessage(error, 'Failed to validate reset token') });
    }
  });

  router.post('/api/auth/reset-password', resetPasswordRateLimiter, async (req, res) => {
    try {
      const token = String(req.body?.token || '').trim();
      const password = String(req.body?.password || '');
      if (!token) return res.status(400).json({ error: 'Token is required' });
      const passwordError = validateNewPassword(password);
      if (passwordError) return res.status(400).json({ error: passwordError });

      const tokenHash = hashResetToken(token);
      const resetToken = await prisma.passwordResetToken.findUnique({
        where: { token_hash: tokenHash },
        select: { id: true, user_id: true, used_at: true, expires_at: true },
      });

      if (!resetToken || resetToken.used_at || new Date(resetToken.expires_at).getTime() <= Date.now()) {
        return res.status(400).json({ error: 'Reset token is invalid or expired' });
      }

      const newPasswordHash = await hashPassword(password);
      await prisma.$transaction([
        prisma.user.update({
          where: { id: resetToken.user_id },
          // token_version +1 = усі раніше видані сесії (в т.ч. викрадені) стають недійсними
          data: { password_hash: newPasswordHash, token_version: { increment: 1 }, updated_at: new Date() },
        }),
        prisma.passwordResetToken.update({
          where: { id: resetToken.id },
          data: { used_at: new Date() },
        }),
        prisma.passwordResetToken.updateMany({
          where: { user_id: resetToken.user_id, used_at: null },
          data: { used_at: new Date() },
        }),
      ]);

      return res.json({ ok: true, message: 'Password updated successfully' });
    } catch (error) {
      console.error('[server] reset-password error:', error);
      return res.status(500).json({ error: publicErrorMessage(error, 'Failed to reset password') });
    }
  });

  router.get('/api/auth/me', requireAuth, (req, res) => {
    ensureSessionCsrfCookie(req, res);
    return res.json({
      user: req.auth.user,
      profile: req.auth.profile,
    });
  });

  router.patch('/api/account/profile', requireAuth, requireCsrf, async (req, res) => {
    try {
      const firstName = String(req.body?.firstName || '').trim();
      const lastName = String(req.body?.lastName || '').trim();
      const email = normalizeEmail(req.body?.email);
      const phoneInput = String(req.body?.phone || '').trim();
      const phone = phoneInput ? normalizePhone(phoneInput) : '';

      if (!firstName) return res.status(400).json({ error: 'First name is required' });
      if (!lastName) return res.status(400).json({ error: 'Last name is required' });
      if (!email || !emailRegex.test(email)) return res.status(400).json({ error: 'Valid email is required' });
      if (!phone) return res.status(400).json({ error: 'Valid phone is required' });

      const currentUserId = req.auth.user.id;
      const currentUser = await prisma.user.findUnique({
        where: { id: currentUserId },
        include: { profile: true },
      });
      if (!currentUser) return res.status(404).json({ error: 'User not found' });

      if (email !== currentUser.email) {
        const existingEmail = await prisma.user.findUnique({
          where: { email },
          select: { id: true },
        });
        if (existingEmail?.id) {
          return res.status(409).json({ error: 'A user with this email already exists' });
        }
      }

      const existingPhone = await prisma.profile.findFirst({
        where: {
          phone,
          NOT: { user_id: currentUserId },
        },
        select: { user_id: true },
      });
      if (existingPhone) {
        return res.status(409).json({ error: 'A user with this phone already exists' });
      }

      const updated = await prisma.$transaction(async (tx) => {
        await tx.user.update({
          where: { id: currentUserId },
          data: {
            email,
            updated_at: new Date(),
          },
        });

        await tx.profile.upsert({
          where: { user_id: currentUserId },
          create: {
            user_id: currentUserId,
            first_name: firstName,
            last_name: lastName,
            phone,
          },
          update: {
            first_name: firstName,
            last_name: lastName,
            phone,
            updated_at: new Date(),
          },
        });

        return tx.user.findUnique({
          where: { id: currentUserId },
          include: { profile: true },
        });
      });

      return res.json(jsonSafe({ ...toAuthPayload(updated) }));
    } catch (error) {
      console.error('[server] update profile error:', error);
      return res.status(500).json({ error: publicErrorMessage(error, 'Failed to update profile') });
    }
  });

  // Вихід відкликає токен: token_version +1 робить недійсними всі раніше видані сесії (вихід на всіх пристроях)
  router.post('/api/auth/logout', requireCsrf, optionalAuth, async (req, res) => {
    try {
      if (req.auth?.user?.id) {
        await prisma.user.update({ where: { id: req.auth.user.id }, data: { token_version: { increment: 1 } } });
      }
    } catch (error) {
      console.error('[server] logout token revoke error:', error);
    }
    clearSessionCookies(res);
    return res.json({ ok: true });
  });

  return router;
}
