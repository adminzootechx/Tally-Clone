import { Injectable } from '@nestjs/common';

export interface RawMail { uid: number; raw: Buffer }
/** The shared statements mailbox: STATEMENT_MAIL_ADDRESS, read over IMAP. */
@Injectable()
export class MailSource {
  /** Null until the mailbox is set up. */
  address(): string | null {
    const e = process.env;
    return e.STATEMENT_MAIL_ADDRESS && e.STATEMENT_IMAP_HOST && e.STATEMENT_IMAP_PASSWORD ? e.STATEMENT_MAIL_ADDRESS.toLowerCase() : null;
  }

  /** Gives each unread email, oldest first, to `handle`; marks it read only when that says it is dealt with. */
  async each(handle: (m: RawMail) => Promise<boolean>, limit: number, until: number): Promise<void> {
    const { ImapFlow } = await import('imapflow');
    const c = new ImapFlow({
      host: process.env.STATEMENT_IMAP_HOST!, port: Number(process.env.STATEMENT_IMAP_PORT ?? 993), secure: true, logger: false,
      auth: { user: process.env.STATEMENT_IMAP_USER || process.env.STATEMENT_MAIL_ADDRESS!, pass: process.env.STATEMENT_IMAP_PASSWORD! },
    });
    c.on('error', (e: Error) => console.error('statement mailbox', e.message));
    await c.connect();
    try {
      const lock = await c.getMailboxLock('INBOX');
      try {
        const uids = (await c.search({ seen: false, since: new Date(Date.now() - 45 * 86400000) }, { uid: true })) || [];
        for (const uid of uids.slice(0, limit)) {
          if (Date.now() > until) break;
          const m = await c.fetchOne(String(uid), { source: { maxLength: 25 * 1024 * 1024 } }, { uid: true });
          if (m && m.source && (await handle({ uid, raw: m.source }))) await c.messageFlagsAdd(String(uid), ['\\Seen'], { uid: true });
        }
      } finally { lock.release(); }
    } finally { await c.logout().catch(() => undefined); }
  }
}
