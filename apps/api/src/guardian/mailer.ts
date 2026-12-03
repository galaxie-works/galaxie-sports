/**
 * Envio do e-mail ao responsável (#1108). Mesmo SMTP do painel (`SMTP_*`, trocável em Ajustes → Credenciais; a API lê
 * na partida). Sem SMTP o fluxo não abre (503): sem o e-mail, o pedido nunca chegaria ao responsável. Em testes e
 * desenvolvimento, `GuardianMailer` é trocado por um falso.
 */
import nodemailer, { type Transporter } from 'nodemailer';

export interface GuardianMail {
  to: string;
  subject: string;
  text: string;
  html: string;
}

export interface GuardianMailer {
  send(mail: GuardianMail): Promise<void>;
}

export interface SmtpConfig {
  host: string;
  port: number;
  user: string;
  password: string;
  from: string;
}

/** SMTP do ambiente; null quando falta host, usuário, senha ou remetente. */
export function smtpFromEnv(env: NodeJS.ProcessEnv = process.env): SmtpConfig | null {
  const host = env.SMTP_HOST?.trim();
  const user = env.SMTP_USER?.trim();
  const password = env.SMTP_PASSWORD;
  const from = env.SMTP_FROM?.trim() || user;
  if (!host || !user || !password || !from) return null;
  const port = Number(env.SMTP_PORT ?? 465);
  return { host, port: Number.isInteger(port) && port > 0 ? port : 465, user, password, from };
}

export class SmtpGuardianMailer implements GuardianMailer {
  private readonly transport: Transporter;

  constructor(private readonly config: SmtpConfig) {
    this.transport = nodemailer.createTransport({
      host: config.host,
      port: config.port,
      secure: config.port === 465,
      auth: { user: config.user, pass: config.password },
    });
  }

  async send(mail: GuardianMail): Promise<void> {
    await this.transport.sendMail({ from: this.config.from, ...mail });
  }
}
