/**
 * Відправка листів через SMTP (nodemailer). Налаштування — змінні SMTP_* і MAIL_FROM.
 * Без SMTP_HOST/SMTP_USER/SMTP_PASS листи не надсилаються (isMailConfigured() === false).
 */
import nodemailer from 'nodemailer';

let transporter = null;

function isMailConfigured() {
  return Boolean(process.env.SMTP_HOST && process.env.SMTP_USER && process.env.SMTP_PASS);
}

function getTransporter() {
  if (transporter) return transporter;

  const port = Number(process.env.SMTP_PORT || 587);
  const secureFlag = String(process.env.SMTP_SECURE || '').trim().toLowerCase();
  transporter = nodemailer.createTransport({
    host: process.env.SMTP_HOST,
    port,
    // 465 — неявний TLS; для 587 використовується STARTTLS
    secure: secureFlag ? secureFlag === 'true' : port === 465,
    auth: { user: process.env.SMTP_USER, pass: process.env.SMTP_PASS },
    connectionTimeout: 10_000,
    greetingTimeout: 10_000,
    socketTimeout: 15_000,
  });
  return transporter;
}

function escapeHtml(value) {
  return String(value)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

async function sendMail({ to, subject, text, html }) {
  if (!isMailConfigured()) throw new Error('SMTP is not configured');
  const from = String(process.env.MAIL_FROM || '').trim() || `Мобі-Люкс <${process.env.SMTP_USER}>`;
  return getTransporter().sendMail({ from, to, subject, text, html });
}

async function sendPasswordResetEmail({ to, resetUrl, ttlMinutes }) {
  const subject = 'Скидання пароля — Мобі-Люкс';
  const text = [
    'Ви (або хтось інший) попросили скинути пароль на сайті Мобі-Люкс.',
    '',
    `Щоб задати новий пароль, перейдіть за посиланням (діє ${ttlMinutes} хв):`,
    resetUrl,
    '',
    'Якщо це були не ви — просто проігноруйте цей лист, пароль залишиться без змін.',
  ].join('\n');
  const safeUrl = escapeHtml(resetUrl);
  const html = `
    <div style="font-family:Inter,Arial,sans-serif;font-size:15px;color:#111;line-height:1.5">
      <p>Ви (або хтось інший) попросили скинути пароль на сайті <b>Мобі-Люкс</b>.</p>
      <p>Щоб задати новий пароль, натисніть кнопку (посилання діє ${ttlMinutes} хв):</p>
      <p><a href="${safeUrl}" style="display:inline-block;background:#ff5722;color:#fff;text-decoration:none;font-weight:700;padding:12px 20px;border-radius:10px">Скинути пароль</a></p>
      <p style="color:#555">Або скопіюйте посилання в браузер:<br><a href="${safeUrl}">${safeUrl}</a></p>
      <p style="color:#555">Якщо це були не ви — просто проігноруйте цей лист, пароль залишиться без змін.</p>
    </div>`;
  return sendMail({ to, subject, text, html });
}

async function sendRegistrationCodeEmail({ to, code, ttlMinutes }) {
  const subject = 'Код підтвердження — Мобі-Люкс';
  const text = [
    'Щоб підтвердити реєстрацію на сайті Мобі-Люкс, введіть код:',
    '',
    code,
    '',
    `Код діє ${ttlMinutes} хв. Якщо ви не реєструвались — просто проігноруйте цей лист.`,
  ].join('\n');
  const safeCode = escapeHtml(code);
  const html = `
    <div style="font-family:Inter,Arial,sans-serif;font-size:15px;color:#111;line-height:1.5">
      <p>Щоб підтвердити реєстрацію на сайті <b>Мобі-Люкс</b>, введіть цей код на сторінці реєстрації:</p>
      <p style="font-size:32px;font-weight:800;letter-spacing:6px;color:#ff5722;margin:16px 0">${safeCode}</p>
      <p style="color:#555">Код діє ${ttlMinutes} хв.</p>
      <p style="color:#555">Якщо ви не реєструвались — просто проігноруйте цей лист.</p>
    </div>`;
  return sendMail({ to, subject, text, html });
}

export { isMailConfigured, sendMail, sendPasswordResetEmail, sendRegistrationCodeEmail };
