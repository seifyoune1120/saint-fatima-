import crypto from 'node:crypto';
import nodemailer from 'nodemailer';
import { db } from './db.ts';

export type NotificationType =
  | 'homework_new'
  | 'homework_24h'
  | 'homework_due_today'
  | 'announcement'
  | 'exam'
  | 'birthday'
  | 'study_group'
  | 'class_community'
  | 'class_community_mention'
  | 'class_community_reply'
  | 'class_community_poll'
  | 'class_community_pin'
  | 'system';

type PushFn = (userId: string, payload: unknown) => void;
let pushNotificationToWs: PushFn | null = null;

export function registerNotificationPush(fn: PushFn) {
  pushNotificationToWs = fn;
}

export function emitRewardEventToUser(userId: string, reward: unknown) {
  if (pushNotificationToWs) {
    pushNotificationToWs(userId, { event: 'reward:received', reward });
  }
}

export function getExternalChannelStatus() {
  const smtpConfigured = Boolean(process.env.SMTP_HOST && process.env.SMTP_USER && process.env.SMTP_PASS);
  const whatsappConfigured = Boolean(process.env.WHATSAPP_ACCESS_TOKEN && process.env.WHATSAPP_PHONE_NUMBER_ID);
  const googleClientConfigured = Boolean(process.env.GOOGLE_CLIENT_ID);
  return { smtpConfigured, whatsappConfigured, googleClientConfigured };
}

async function sendEmailIfConfigured(toEmail: string, subject: string, textBody: string): Promise<string> {
  const { smtpConfigured } = getExternalChannelStatus();
  if (!smtpConfigured) return 'optional_in_app_only';
  try {
    const transporter = nodemailer.createTransport({
      host: process.env.SMTP_HOST,
      port: Number(process.env.SMTP_PORT || 587),
      secure: Number(process.env.SMTP_PORT || 587) === 465,
      auth: {
        user: process.env.SMTP_USER,
        pass: process.env.SMTP_PASS,
      },
    });
    await transporter.sendMail({
      from: process.env.SMTP_FROM || process.env.SMTP_USER,
      to: toEmail,
      subject: `[YEAR 10 – CLASS 10 D | Saint Fatima International School] ${subject}`,
      text: textBody,
    });
    return 'sent';
  } catch (err) {
    console.error('SMTP email dispatch error:', err);
    return 'failed';
  }
}

async function sendWhatsAppIfConfigured(toPhone: string, title: string, body: string): Promise<string> {
  const { whatsappConfigured } = getExternalChannelStatus();
  if (!whatsappConfigured) return 'not_configured';
  const normalizedPhone = toPhone.replace(/[^\d]/g, '');
  if (!normalizedPhone) return 'invalid_phone';
  try {
    const version = process.env.WHATSAPP_API_VERSION || 'v21.0';
    const phoneNumberId = process.env.WHATSAPP_PHONE_NUMBER_ID;
    const response = await fetch(`https://graph.facebook.com/${version}/${phoneNumberId}/messages`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${process.env.WHATSAPP_ACCESS_TOKEN}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        messaging_product: 'whatsapp',
        to: normalizedPhone,
        type: 'text',
        text: {
          preview_url: false,
          body: `YEAR 10 – CLASS 10 D | Saint Fatima International School (IGCSE May/June 2027)\n${title}\n${body}`,
        },
      }),
    });
    if (!response.ok) {
      console.error('WhatsApp Business API error status:', response.status);
      return 'failed';
    }
    return 'sent';
  } catch (err) {
    console.error('WhatsApp dispatch error:', err);
    return 'failed';
  }
}

export async function dispatchNotificationToUser(params: {
  userId: string;
  type: NotificationType;
  title: string;
  body: string;
  linkPage?: string;
  linkRefId?: string;
  sendExternal?: boolean;
}) {
  const user = db.prepare(`
    SELECT id, email, phone, email_notifications, whatsapp_notifications, whatsapp_consent
    FROM users WHERE id = ?
  `).get(params.userId) as {
    id: string;
    email: string;
    phone: string;
    email_notifications: number;
    whatsapp_notifications: number;
    whatsapp_consent: number;
  } | undefined;

  if (!user) return null;

  let emailStatus = 'disabled';
  let whatsappStatus = 'disabled';

  if (params.sendExternal) {
    if (user.email_notifications === 1) {
      emailStatus = await sendEmailIfConfigured(user.email, params.title, params.body);
    }
    if (user.whatsapp_notifications === 1 && user.whatsapp_consent === 1) {
      whatsappStatus = await sendWhatsAppIfConfigured(user.phone, params.title, params.body);
    } else if (user.whatsapp_notifications === 1 && user.whatsapp_consent !== 1) {
      whatsappStatus = 'skipped_no_consent';
    }
  }

  const id = `notif-${crypto.randomUUID()}`;
  const now = new Date().toISOString();

  db.prepare(`
    INSERT INTO notifications (
      id, user_id, type, title, body, link_page, link_ref_id,
      is_read, channel_email_status, channel_whatsapp_status, created_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, 0, ?, ?, ?)
  `).run(
    id,
    user.id,
    params.type,
    params.title,
    params.body,
    params.linkPage || 'dashboard',
    params.linkRefId || '',
    emailStatus,
    whatsappStatus,
    now
  );

  const record = {
    id,
    user_id: user.id,
    type: params.type,
    title: params.title,
    body: params.body,
    link_page: params.linkPage || 'dashboard',
    link_ref_id: params.linkRefId || '',
    is_read: 0,
    channel_email_status: emailStatus,
    channel_whatsapp_status: whatsappStatus,
    created_at: now,
  };

  if (pushNotificationToWs) {
    pushNotificationToWs(user.id, { event: 'notification:new', notification: record });
  }

  return record;
}

export async function broadcastNotificationToClass(params: {
  excludeUserId?: string;
  type: NotificationType;
  title: string;
  body: string;
  linkPage?: string;
  linkRefId?: string;
  sendExternal?: boolean;
}) {
  const users = db.prepare('SELECT id FROM users').all() as Array<{ id: string }>;
  for (const u of users) {
    if (params.excludeUserId && u.id === params.excludeUserId) continue;
    await dispatchNotificationToUser({
      userId: u.id,
      type: params.type,
      title: params.title,
      body: params.body,
      linkPage: params.linkPage,
      linkRefId: params.linkRefId,
      sendExternal: params.sendExternal,
    });
  }
}
