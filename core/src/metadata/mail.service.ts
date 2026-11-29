import { Inject, Injectable, Logger } from '@nestjs/common';
import nodemailer, { type Transporter } from 'nodemailer';
import { APP_CONFIG, type AppConfig } from '../platform/config.js';

export interface MailMessage {
  to: string | string[];
  subject: string;
  text?: string;
  html?: string;
  attachments?: Array<{ filename: string; content: Buffer; contentType?: string }>;
}

/** Outgoing e-mail over SMTP. Without SMTP_URL the message is only logged (nothing leaves the server). */
@Injectable()
export class MailService {
  private readonly logger = new Logger('Mail');
  private transport: Transporter | undefined;

  constructor(@Inject(APP_CONFIG) private readonly config: AppConfig) {}

  get enabled(): boolean {
    return Boolean(this.config.SMTP_URL);
  }

  async send(msg: MailMessage): Promise<{ messageId: string | null }> {
    if (!this.config.SMTP_URL) {
      this.logger.log(`(sin SMTP) correo a ${String(msg.to)}: ${msg.subject}`);
      return { messageId: null };
    }
    this.transport ??= nodemailer.createTransport(this.config.SMTP_URL);
    const info = await this.transport.sendMail({ from: this.config.MAIL_FROM, ...msg });
    return { messageId: info.messageId ?? null };
  }
}
