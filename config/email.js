import nodemailer from 'nodemailer';
import dotenv from 'dotenv';
dotenv.config();

const PLACEHOLDER_HOSTS = new Set(['smtp.example.com', 'your-smtp-host']);
const PLACEHOLDER_USERS = new Set(['your-smtp-username']);
const PLACEHOLDER_PASSES = new Set(['your-smtp-password']);

export class EmailConfigError extends Error {
    constructor(message, missing = []) {
        super(message);
        this.name = 'EmailConfigError';
        this.code = 'EMAIL_NOT_CONFIGURED';
        this.missing = missing;
    }
}

export const redactEmailSecrets = (text = '') => {
    let output = String(text).replace(/(\/\/)([^:@/\s]+):([^@/\s]+)@/g, '$1***:***@');
    const pass = process.env.SMTP_PASS?.trim();
    if (pass) {
        output = output.split(pass).join('***');
    }
    return output;
};

const getEmailConfig = () => {
    const host = process.env.SMTP_HOST?.trim() || '';
    const rawPort = process.env.SMTP_PORT?.trim() || '';
    const port = Number(rawPort);
    const secureRaw = process.env.SMTP_SECURE?.trim().toLowerCase() || '';
    const secure = secureRaw ? secureRaw === 'true' : port === 465;
    const user = process.env.SMTP_USER?.trim() || '';
    const pass = process.env.SMTP_PASS?.trim() || '';
    const from = process.env.SMTP_FROM?.trim() || '';

    return { host, rawPort, port, secure, user, pass, from };
};

export const getEmailStatus = () => {
    const config = getEmailConfig();
    const missing = [];

    if (!config.host || PLACEHOLDER_HOSTS.has(config.host.toLowerCase())) {
        missing.push('SMTP_HOST');
    }
    if (!config.rawPort || !Number.isInteger(config.port) || config.port < 1 || config.port > 65535) {
        missing.push('SMTP_PORT');
    }
    if (!config.user || PLACEHOLDER_USERS.has(config.user.toLowerCase())) {
        missing.push('SMTP_USER');
    }
    if (!config.pass || PLACEHOLDER_PASSES.has(config.pass)) {
        missing.push('SMTP_PASS');
    }
    if (!config.from || config.from.includes('no-reply@example.com')) {
        missing.push('SMTP_FROM');
    }

    return {
        configured: missing.length === 0,
        missing,
    };
};

let cachedTransporter = null;
let cachedKey = '';

const buildConfigKey = (config) =>
    `${config.host}|${config.port}|${config.secure}|${config.user}|${config.pass}|${config.from}`;

export const getTransporter = () => {
    const status = getEmailStatus();
    if (!status.configured) {
        throw new EmailConfigError(
            `Email delivery is not configured (missing: ${status.missing.join(', ')}).`,
            status.missing,
        );
    }

    const config = getEmailConfig();
    const key = buildConfigKey(config);

    if (!cachedTransporter || cachedKey !== key) {
        cachedTransporter = nodemailer.createTransport({
            host: config.host,
            port: config.port,
            secure: config.secure,
            auth: {
                user: config.user,
                pass: config.pass,
            },
            connectionTimeout: 10000,
            greetingTimeout: 10000,
            socketTimeout: 15000,
        });
        cachedKey = key;
    }

    return { transporter: cachedTransporter, from: config.from };
};

export const resetTransporterCache = () => {
    cachedTransporter = null;
    cachedKey = '';
};

export const verifySmtpConfiguration = async () => {
    const { transporter } = getTransporter();
    try {
        await transporter.verify();
        return true;
    } catch (error) {
        throw new Error(redactEmailSecrets(error?.message || 'SMTP verification failed.'));
    }
};

const escapeHtml = (value = '') =>
    String(value)
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;')
        .replace(/'/g, '&#39;');

export const sendPasswordResetEmail = async ({ to, name, resetUrl }) => {
    const { transporter, from } = getTransporter();
    const firstName = name?.trim().split(' ')[0] || 'there';

    try {
        await transporter.sendMail({
            from,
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
        
<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <meta name="color-scheme" content="light" />
  <title>Reset Your Frame Password</title>
</head>

<body style="
  margin: 0;
  padding: 0;
  background-color: #f4f5f7;
  font-family: Arial, Helvetica, sans-serif;
  color: #171717;
">

  <table role="presentation" width="100%" cellspacing="0"
    cellpadding="0" border="0" style="background-color:#f4f5f7;">
    <tr>
      <td align="center" style="padding:40px 16px;">

        <table role="presentation" width="100%" cellspacing="0"
          cellpadding="0" border="0"
          style="
            max-width:520px;
            background:#ffffff;
            border-radius:16px;
            overflow:hidden;
          ">

          <!-- Header -->
          <tr>
            <td align="center" style="padding:35px 30px 20px;">

              <div style="
                font-size:28px;
                font-weight:800;
                letter-spacing:-1px;
                color:#111111;
              ">
                Frame<span style="color:#6366f1;">.</span>
              </div>

              <p style="
                margin:10px 0 0;
                font-size:13px;
                color:#888888;
                letter-spacing:1.5px;
                text-transform:uppercase;
              ">
                Account Security
              </p>

            </td>
          </tr>

          <!-- Main Content -->
          <tr>
            <td style="padding:20px 35px 35px;">

              <!-- Icon -->
              <table role="presentation" align="center"
                cellspacing="0" cellpadding="0">
                <tr>
                  <td align="center" style="
                    width:64px;
                    height:64px;
                    background:#eef2ff;
                    border-radius:50%;
                    font-size:28px;
                  ">
                    🔐
                  </td>
                </tr>
              </table>

              <h1 style="
                margin:25px 0 12px;
                text-align:center;
                font-size:27px;
                line-height:1.3;
                font-weight:700;
                color:#111111;
                letter-spacing:-0.7px;
              ">
                Reset your password
              </h1>

              <p style="
                margin:0 0 18px;
                text-align:center;
                font-size:15px;
                line-height:1.7;
                color:#666666;
              ">
                Hi ${escapeHtml(firstName)},
              </p>

              <p style="
                margin:0 0 28px;
                text-align:center;
                font-size:15px;
                line-height:1.8;
                color:#555555;
              ">
                We received a request to reset your
                <strong style="color:#222222;">Frame</strong>
                account password. Click the button below to
                create a new password.
              </p>

              <!-- CTA Button -->
              <table role="presentation" width="100%"
                cellspacing="0" cellpadding="0">
                <tr>
                  <td align="center">

                    <a href="${escapeHtml(resetUrl)}"
                      target="_blank"
                      style="
                        display:inline-block;
                        padding:16px 38px;
                        background-color:#6366f1;
                        color:#ffffff;
                        text-decoration:none;
                        font-size:15px;
                        font-weight:700;
                        border-radius:9px;
                        letter-spacing:0.2px;
                      ">
                      Reset My Password →
                    </a>

                  </td>
                </tr>
              </table>

              <!-- Expiry Notice -->
              <table role="presentation" width="100%"
                cellspacing="0" cellpadding="0"
                style="margin-top:30px;">
                <tr>
                  <td style="
                    padding:16px;
                    background:#f8f9ff;
                    border:1px solid #e5e7ff;
                    border-radius:10px;
                  ">
                    <p style="
                      margin:0;
                      font-size:13px;
                      line-height:1.7;
                      color:#555577;
                      text-align:center;
                    ">
                      ⏱ <strong>Link expires in 30 minutes.</strong><br/>
                      For your security, this link can only be used once.
                    </p>
                  </td>
                </tr>
              </table>

              <!-- Alternative Link -->
              <p style="
                margin:28px 0 8px;
                font-size:13px;
                line-height:1.7;
                color:#888888;
                text-align:center;
              ">
                If the button doesn't work, copy and paste this link
                into your browser:
              </p>

              <p style="
                margin:0;
                text-align:center;
                font-size:12px;
                line-height:1.7;
                word-break:break-all;
              ">
                <a href="${escapeHtml(resetUrl)}"
                  style="color:#6366f1;text-decoration:underline;">
                  ${escapeHtml(resetUrl)}
                </a>
              </p>

              <!-- Security Message -->
              <div style="
                margin-top:30px;
                padding-top:22px;
                border-top:1px solid #eeeeee;
              ">
                <p style="
                  margin:0;
                  font-size:13px;
                  line-height:1.8;
                  color:#777777;
                  text-align:center;
                ">
                  <strong style="color:#444444;">
                    Didn't request a password reset?
                  </strong>
                  <br/>
                  No worries! You can safely ignore this email.
                  Your password will remain unchanged.
                </p>
              </div>

            </td>
          </tr>

          <!-- Footer -->
          <tr>
            <td align="center" style="
              padding:24px 25px;
              background:#fafafa;
              border-top:1px solid #eeeeee;
            ">

              <p style="
                margin:0 0 8px;
                font-size:13px;
                font-weight:600;
                color:#444444;
              ">
                The Frame Team
              </p>

              <p style="
                margin:0;
                font-size:11px;
                line-height:1.7;
                color:#999999;
              ">
                This is an automated security email.<br/>
                Please do not reply to this message.
              </p>

              <p style="
                margin:14px 0 0;
                font-size:11px;
                color:#bbbbbb;
              ">
                © ${new Date().getFullYear()} Frame. All rights reserved.
              </p>

            </td>
          </tr>

        </table>

      </td>
    </tr>
  </table>

</body>
</html>

      `,
        });
    } catch (error) {
        throw new Error(redactEmailSecrets(error?.message || 'Failed to send password reset email.'));
    }
};

export const sendPasswordChangedEmail = async ({ to, name }) => {
    const { transporter, from } = getTransporter();
    const firstName = name?.trim().split(' ')[0] || 'there';

    try {
        await transporter.sendMail({
            from,
            to,
            subject: 'Your Frame password was changed',
            text: [
                `Hi ${firstName},`,
                '',
                'This is a confirmation that the password for your Frame account was recently changed.',
                'If you made this change, you do not need to take any further action.',
                'If you did not change your password, please reset your password immediately and review your account.',
            ].join('\n'),
            html: `
       
<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <meta name="color-scheme" content="light" />
  <title>Password Changed Successfully</title>
</head>

<body style="
  margin:0;
  padding:0;
  background-color:#f4f5f7;
  font-family:Arial,Helvetica,sans-serif;
  color:#171717;
">

  <table role="presentation" width="100%" cellspacing="0"
    cellpadding="0" border="0" style="background:#f4f5f7;">
    <tr>
      <td align="center" style="padding:40px 16px;">

        <table role="presentation" width="100%" cellspacing="0"
          cellpadding="0" border="0"
          style="
            max-width:520px;
            background:#ffffff;
            border-radius:16px;
            overflow:hidden;
          ">

          <!-- Header -->
          <tr>
            <td align="center" style="padding:35px 30px 20px;">

              <div style="
                font-size:28px;
                font-weight:800;
                letter-spacing:-1px;
                color:#111111;
              ">
                Frame<span style="color:#6366f1;">.</span>
              </div>

              <p style="
                margin:10px 0 0;
                font-size:13px;
                color:#888888;
                letter-spacing:1.5px;
                text-transform:uppercase;
              ">
                Account Security
              </p>

            </td>
          </tr>

          <!-- Main Content -->
          <tr>
            <td style="padding:20px 35px 35px;">

              <!-- Success Icon -->
              <table role="presentation" align="center"
                cellspacing="0" cellpadding="0">
                <tr>
                  <td align="center" style="
                    width:64px;
                    height:64px;
                    background:#ecfdf3;
                    border-radius:50%;
                    font-size:30px;
                  ">
                    ✓
                  </td>
                </tr>
              </table>

              <h1 style="
                margin:25px 0 12px;
                text-align:center;
                font-size:27px;
                line-height:1.3;
                font-weight:700;
                color:#111111;
                letter-spacing:-0.7px;
              ">
                Password changed!
              </h1>

              <p style="
                margin:0 0 22px;
                text-align:center;
                font-size:15px;
                line-height:1.7;
                color:#666666;
              ">
                Hi ${escapeHtml(firstName)},
              </p>

              <p style="
                margin:0 0 20px;
                text-align:center;
                font-size:15px;
                line-height:1.8;
                color:#555555;
              ">
                Your <strong style="color:#222222;">Frame</strong>
                account password has been successfully changed.
              </p>

              <!-- Success Notice -->
              <table role="presentation" width="100%"
                cellspacing="0" cellpadding="0">
                <tr>
                  <td style="
                    padding:18px;
                    background:#f0fdf4;
                    border:1px solid #dcfce7;
                    border-radius:10px;
                  ">
                    <p style="
                      margin:0;
                      text-align:center;
                      font-size:14px;
                      line-height:1.7;
                      color:#166534;
                    ">
                      <strong>✓ Your account is updated</strong><br/>
                      Your new password is now active.
                    </p>
                  </td>
                </tr>
              </table>

              <p style="
                margin:26px 0 20px;
                text-align:center;
                font-size:14px;
                line-height:1.8;
                color:#666666;
              ">
                If you made this change, no further action is needed.
                You can continue using Frame with your new password.
              </p>

              <!-- Security Warning -->
              <table role="presentation" width="100%"
                cellspacing="0" cellpadding="0">
                <tr>
                  <td style="
                    padding:18px;
                    background:#fff8ed;
                    border:1px solid #ffebc2;
                    border-radius:10px;
                  ">
                    <p style="
                      margin:0 0 7px;
                      font-size:14px;
                      font-weight:700;
                      color:#92400e;
                    ">
                      ⚠ Didn't change your password?
                    </p>

                    <p style="
                      margin:0;
                      font-size:13px;
                      line-height:1.8;
                      color:#925f19;
                    ">
                      If you didn't make this change, your account
                      may be at risk. Reset your password immediately
                      and review your account security.
                    </p>
                  </td>
                </tr>
              </table>

              <!-- Security Reminder -->
              <p style="
                margin:25px 0 0;
                text-align:center;
                font-size:13px;
                line-height:1.8;
                color:#888888;
              ">
                For your security, never share your password
                or verification codes with anyone.
              </p>

            </td>
          </tr>

          <!-- Footer -->
          <tr>
            <td align="center" style="
              padding:24px 25px;
              background:#fafafa;
              border-top:1px solid #eeeeee;
            ">

              <p style="
                margin:0 0 8px;
                font-size:13px;
                font-weight:600;
                color:#444444;
              ">
                The Frame Team
              </p>

              <p style="
                margin:0;
                font-size:11px;
                line-height:1.7;
                color:#999999;
              ">
                This is an automated security notification.<br/>
                Please do not reply to this message.
              </p>

              <p style="
                margin:14px 0 0;
                font-size:11px;
                color:#bbbbbb;
              ">
                © ${new Date().getFullYear()} Frame. All rights reserved.
              </p>

            </td>
          </tr>

        </table>

      </td>
    </tr>
  </table>

</body>
</html>

      `,
        });
    } catch (error) {
        throw new Error(redactEmailSecrets(error?.message || 'Failed to send password confirmation email.'));
    }
};
