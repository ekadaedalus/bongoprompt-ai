// Sends transactional email through the Resend HTTP API (https://resend.com/docs/api-reference/emails/send-email).
// Server-only. Generic on purpose: used for verification codes, and later password resets and trip confirmations.

export interface EmailMessage {
  to: string;
  subject: string;
  html: string;
  text: string;
}

/**
 * Sends one email. Throws if Resend rejects it or cannot be reached, so callers can show their own error.
 * Without RESEND_API_KEY (local development) nothing is sent: the message is printed to the server console.
 */
export async function sendEmail({ to, subject, html, text }: EmailMessage): Promise<void> {
  const apiKey = process.env.RESEND_API_KEY;
  if (!apiKey) {
    console.warn(
      `[email] RESEND_API_KEY is not set, so this email was not sent. It is printed here instead.\n` +
        `  To: ${to}\n  Subject: ${subject}\n\n${text}\n`
    );
    return;
  }

  const from = process.env.EMAIL_FROM;
  if (!from) throw new Error("EMAIL_FROM is not set. It is required when RESEND_API_KEY is set.");

  const res = await fetch("https://api.resend.com/emails", {
    method: "POST",
    headers: { Authorization: `Bearer ${apiKey}`, "Content-Type": "application/json" },
    body: JSON.stringify({ from, to: [to], subject, html, text }),
    signal: AbortSignal.timeout(10_000),
  });
  if (!res.ok) {
    const detail = await res.text().catch(() => "");
    throw new Error(`Resend returned ${res.status}: ${detail}`);
  }
}
