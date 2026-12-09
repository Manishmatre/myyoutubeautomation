import nodemailer from "nodemailer";

const smtpHost = process.env.SMTP_HOST || "";
const smtpPort = Number(process.env.SMTP_PORT) || 587;
const smtpUser = process.env.SMTP_USER || "";
const smtpPass = process.env.SMTP_PASS || "";
const smtpFrom = process.env.SMTP_FROM || smtpUser;

const transporter = smtpHost && smtpUser && smtpPass ? nodemailer.createTransport({
  host: smtpHost,
  port: smtpPort,
  secure: smtpPort === 465,
  auth: {
    user: smtpUser,
    pass: smtpPass,
  },
}) : null;

export async function sendEmail(options: {
  to: string;
  subject: string;
  text?: string;
  html?: string;
}): Promise<{ success: boolean; messageId?: string; error?: string }> {
  if (!transporter || !smtpFrom) {
    return { success: false, error: "SMTP is not configured. Set SMTP_HOST, SMTP_USER, SMTP_PASS, and SMTP_FROM." };
  }
  try {
    const info = await transporter.sendMail({
      from: smtpFrom,
      to: options.to,
      subject: options.subject,
      text: options.text,
      html: options.html,
    });
    console.log(`[Email Sent] MessageId: ${info.messageId} to ${options.to}`);
    return { success: true, messageId: info.messageId };
  } catch (err: unknown) {
    const msg = err instanceof Error ? err.message : String(err);
    console.warn(`[Email Delivery Skipped/Error] (${options.to}):`, msg);
    return { success: false, error: msg };
  }
}

export async function sendWelcomeEmail(to: string, userName: string): Promise<void> {
  const html = `
    <div style="font-family: Arial, sans-serif; background: #090B18; color: #F8FAFC; padding: 32px; border-radius: 12px; max-width: 600px; margin: auto;">
      <h1 style="color: #8247FF; margin-bottom: 8px;">Welcome to ViralMotionStudio</h1>
      <p style="color: #A1A8BC; font-size: 15px; line-height: 1.6;">
        Hi ${userName || "Creator"}, your AI video production and automated YouTube publishing studio is ready.
      </p>
      <div style="background: #12162B; border: 1px solid rgba(130,71,255,0.25); border-radius: 8px; padding: 20px; margin: 24px 0;">
        <h3 style="margin-top: 0; color: #22D3EE;">Your Capabilities:</h3>
        <ul style="color: #E2E8F0; padding-left: 20px; line-height: 1.8;">
          <li>Automated 30 FPS Remotion Motion Graphics</li>
          <li>Neural Edge Voiceover & Word-by-Word Captions</li>
          <li>YouTube Data API v3 Direct Channel Publishing</li>
          <li>Dual Format Creation (9:16 Shorts & 16:9 Documentaries)</li>
        </ul>
      </div>
      <p style="color: #64748B; font-size: 12px;">Powered by ${smtpFrom}</p>
    </div>
  `;

  await sendEmail({
    to,
    subject: "Welcome to ViralMotionStudio — Turn Ideas Into Cinematic Experiences",
    html,
  });
}

export async function sendPublishSuccessEmail(
  to: string,
  videoTitle: string,
  youtubeUrl: string,
): Promise<void> {
  const html = `
    <div style="font-family: Arial, sans-serif; background: #090B18; color: #F8FAFC; padding: 32px; border-radius: 12px; max-width: 600px; margin: auto;">
      <h2 style="color: #10B981; margin-bottom: 8px;">Video Published to YouTube!</h2>
      <p style="color: #A1A8BC; font-size: 15px;">Your video <strong>"${videoTitle}"</strong> was successfully uploaded and published.</p>
      <a href="${youtubeUrl}" style="display: inline-block; background: #FF0033; color: #FFFFFF; text-decoration: none; padding: 12px 24px; border-radius: 6px; font-weight: bold; margin: 16px 0;">View on YouTube</a>
    </div>
  `;

  await sendEmail({
    to,
    subject: `Published: ${videoTitle}`,
    html,
  });
}

export async function sendPasswordResetEmail(
  to: string,
  userName: string,
  code: string,
): Promise<{ success: boolean; error?: string }> {
  const html = `
    <div style="font-family: Arial, sans-serif; background: #090B18; color: #F8FAFC; padding: 32px; border-radius: 12px; max-width: 560px; margin: auto;">
      <h2 style="color: #8247FF; margin-bottom: 8px;">Reset Your Password</h2>
      <p style="color: #A1A8BC; font-size: 14px; line-height: 1.6;">
        Hi ${userName || "Creator"}, use the 6-digit verification code below to reset your ViralMotion Studio password. This code expires in 15 minutes.
      </p>
      <div style="background: #12162B; border: 1px solid rgba(130,71,255,0.4); border-radius: 10px; padding: 18px; text-align: center; margin: 20px 0;">
        <span style="font-size: 28px; font-weight: 800; letter-spacing: 6px; color: #22D3EE;">${code}</span>
      </div>
      <p style="color: #64748B; font-size: 12px;">If you did not request a password reset, you can safely ignore this email.</p>
    </div>
  `;

  return sendEmail({
    to,
    subject: `ViralMotion Studio Password Reset Code: ${code}`,
    text: `Your ViralMotion Studio password reset code is: ${code} (valid for 15 minutes).`,
    html,
  });
}

export async function getSmtpStatus(): Promise<{
  configured: boolean;
  host: string;
  from: string;
}> {
  return {
    configured: Boolean(transporter && smtpFrom),
    host: smtpHost,
    from: smtpFrom,
  };
}

