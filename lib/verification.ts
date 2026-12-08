import { createHash, randomInt, timingSafeEqual } from "node:crypto";
import { db } from "./db";
import { sendEmail } from "./email";

// One-time email codes: 6 digits, valid 10 minutes, 5 wrong tries, one new code per 60 seconds.
// Used for sign-up verification and for password resets. Both share the verify_* columns on users:
// a user has at most one live code, and a new one (for either purpose) replaces the old one.
// Either code proves the same thing: whoever enters it can read that inbox.
const CODE_TTL_MS = 10 * 60 * 1000;
export const MAX_ATTEMPTS = 5;
const RESEND_COOLDOWN_MS = 60 * 1000;

export const SEND_FAILED_MESSAGE = "We couldn't send the code. Please try again.";

/** What to tell the user when checkCode does not return "ok". */
export const CODE_ERROR_MESSAGES = {
  incorrect: "That code is incorrect.",
  expired: "That code has expired. Please request a new one.",
  too_many: "Too many attempts. Please request a new code.",
} as const;

export type CodePurpose = "verify" | "reset";

const EMAILS: Record<CodePurpose, (code: string) => { subject: string; text: string; html: string }> = {
  verify: (code) => ({
    subject: "Your BongoPrompt verification code",
    text: `Your BongoPrompt verification code is ${code}\n\nIt expires in 10 minutes. If you didn't try to sign up, you can ignore this email.`,
    html: `<div style="font-family:Arial,Helvetica,sans-serif;color:#1e293b;max-width:480px">
  <p>Your BongoPrompt verification code is:</p>
  <p style="font-size:32px;font-weight:bold;letter-spacing:8px;margin:16px 0">${code}</p>
  <p>It expires in 10 minutes.</p>
  <p style="color:#64748b;font-size:13px">If you didn't try to sign up, you can ignore this email.</p>
</div>`,
  }),
  reset: (code) => ({
    subject: "Your BongoPrompt password reset code",
    text: `Your BongoPrompt password reset code is ${code}\n\nIt expires in 10 minutes. If you didn't ask to reset your password, you can ignore this email. Your password has not been changed.`,
    html: `<div style="font-family:Arial,Helvetica,sans-serif;color:#1e293b;max-width:480px">
  <p>Your BongoPrompt password reset code is:</p>
  <p style="font-size:32px;font-weight:bold;letter-spacing:8px;margin:16px 0">${code}</p>
  <p>It expires in 10 minutes.</p>
  <p style="color:#64748b;font-size:13px">If you didn't ask to reset your password, you can ignore this email. Your password has not been changed.</p>
</div>`,
  }),
};

function hashCode(code: string): string {
  return createHash("sha256").update(code).digest("hex");
}

function secondsUntilResend(sentAt: number | null, now: number): number {
  if (!sentAt) return 0;
  return Math.max(0, Math.ceil((sentAt + RESEND_COOLDOWN_MS - now) / 1000));
}

export type SendResult =
  | { status: "sent"; resendIn: number }
  | { status: "cooldown"; resendIn: number }
  | { status: "failed" };

/**
 * Emails a new code to the user, replacing any earlier one and resetting the attempt count.
 * Respects the 60-second cooldown: inside it nothing is sent and the earlier code stays valid.
 */
export async function sendCode(userId: number, email: string, purpose: CodePurpose): Promise<SendResult> {
  const now = Date.now();
  const row = db.prepare("SELECT verify_sent_at FROM users WHERE id = ?").get(userId);
  const previousSentAt = row?.verify_sent_at == null ? null : Number(row.verify_sent_at);

  // Claim the send slot before the (slow) email call, so a double click cannot send two emails.
  const claimed = db
    .prepare("UPDATE users SET verify_sent_at = ? WHERE id = ? AND (verify_sent_at IS NULL OR verify_sent_at <= ?)")
    .run(now, userId, now - RESEND_COOLDOWN_MS);
  if (Number(claimed.changes) === 0) {
    return { status: "cooldown", resendIn: secondsUntilResend(previousSentAt, now) || 1 };
  }

  const code = String(randomInt(0, 1_000_000)).padStart(6, "0");
  try {
    await sendEmail({ to: email, ...EMAILS[purpose](code) });
  } catch (err) {
    console.error(`[verification] Could not send the ${purpose} code email:`, err);
    // Give the slot back so the user can retry straight away.
    db.prepare("UPDATE users SET verify_sent_at = ? WHERE id = ? AND verify_sent_at = ?").run(previousSentAt, userId, now);
    return { status: "failed" };
  }

  db.prepare(
    "UPDATE users SET verify_code_hash = ?, verify_expires_at = ?, verify_attempts = 0 WHERE id = ?"
  ).run(hashCode(code), now + CODE_TTL_MS, userId);
  return { status: "sent", resendIn: RESEND_COOLDOWN_MS / 1000 };
}

/** Sign-up verification code. */
export function sendVerificationCode(userId: number, email: string): Promise<SendResult> {
  return sendCode(userId, email, "verify");
}

export type CheckResult = "ok" | "incorrect" | "expired" | "too_many";

export interface StoredCode {
  hash: string | null;
  expiresAt: number | null;
  attempts: number;
}

/** Reads the code fields of a users row (as selected with verify_code_hash, verify_expires_at, verify_attempts). */
export function storedCodeFromRow(row: Record<string, unknown>): StoredCode {
  return {
    hash: row.verify_code_hash == null ? null : String(row.verify_code_hash),
    expiresAt: row.verify_expires_at == null ? null : Number(row.verify_expires_at),
    attempts: Number(row.verify_attempts ?? 0),
  };
}

/** Checks a code against the stored hash. A wrong code uses up one of the attempts. */
export function checkVerificationCode(userId: number, stored: StoredCode, code: string): CheckResult {
  if (stored.attempts >= MAX_ATTEMPTS) return "too_many";
  if (!stored.hash || !stored.expiresAt || stored.expiresAt <= Date.now()) return "expired";

  const expected = Buffer.from(stored.hash, "hex");
  const actual = Buffer.from(hashCode(code), "hex");
  if (expected.length === actual.length && timingSafeEqual(actual, expected)) return "ok";

  db.prepare("UPDATE users SET verify_attempts = verify_attempts + 1 WHERE id = ?").run(userId);
  return stored.attempts + 1 >= MAX_ATTEMPTS ? "too_many" : "incorrect";
}

/** Marks the email verified and clears the code fields. */
export function markEmailVerified(userId: number) {
  db.prepare(
    `UPDATE users SET email_verified = 1, verify_code_hash = NULL, verify_expires_at = NULL,
     verify_attempts = 0, verify_sent_at = NULL WHERE id = ?`
  ).run(userId);
}
