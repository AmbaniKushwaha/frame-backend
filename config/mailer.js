import nodemailer from 'nodemailer';

const getMailerConfig = () => {
  const host = process.env.SMTP_HOST?.trim();
  const port = Number(process.env.SMTP_PORT || 587);
  const secure = process.env.SMTP_SECURE
    ? process.env.SMTP_SECURE.trim().toLowerCase() === 'true'
    : port === 465;
  const user = process.env.SMTP_USER?.trim();
  const pass = process.env.SMTP_PASS?.trim();
  const from = process.env.MAIL_FROM?.trim() || user || 'Frame <no-reply@frame.local>';

  return { host, port, secure, user, pass, from };
};

const createTransporter = (config) => {
  if (!config.host) {
    if (process.env.NODE_ENV === 'production') {
      throw new Error('Email settings are missing. Configure SMTP_HOST and MAIL_FROM in .env.');
    }
    console.warn('SMTP_HOST is not set; password reset email delivery skipped in development.');
    return nodemailer.createTransport({ jsonTransport: true });
  }

  return nodemailer.createTransport({
    host: config.host,
    port: config.port,
    secure: config.secure,
    auth: config.user && config.pass ? { user: config.user, pass: config.pass } : undefined,
  });
};

export const sendPasswordResetEmail = async ({ to, name, resetUrl }) => {
  const config = getMailerConfig();
  const transporter = createTransporter(config);
  const firstName = name?.trim().split(' ')[0] || 'there';

  await transporter.sendMail({
    from: config.from,
    to,
    subject: 'Reset your Frame password',
    text: [
      `Hi ${firstName},`,
      '',
      'We received a request to reset your Frame password.',
      'Use this single-use link within 30 minutes to choose a new password:',
      resetUrl,
      '',
      'If you did not request this, you can safely ignore this email.',
    ].join('\n'),
    html: `
      <p>Hi ${firstName},</p>
      <p>We received a request to reset your Frame password.</p>
      <p><a href="${resetUrl}">Reset your password</a> (this single-use link expires in 30 minutes).</p>
      <p>If you did not request this, you can safely ignore this email.</p>
    `,
  });
};
