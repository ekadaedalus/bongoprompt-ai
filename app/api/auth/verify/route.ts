import { NextResponse } from "next/server";
import { db } from "@/lib/db";
import { startSession, toPublicUser } from "@/lib/auth";
import { checkVerificationCode, markEmailVerified } from "@/lib/verification";

const MESSAGES = {
  incorrect: "That code is incorrect.",
  expired: "That code has expired. Please request a new one.",
  too_many: "Too many attempts. Please request a new code.",
} as const;

export async function POST(req: Request) {
  const { email, code } = await req.json().catch(() => ({}));
  const cleanEmail = String(email ?? "").trim().toLowerCase();
  const cleanCode = String(code ?? "").replace(/\s/g, "");

  if (!/^\d{6}$/.test(cleanCode)) {
    return NextResponse.json({ error: "Please enter the 6-digit code from the email." }, { status: 400 });
  }

  const row = db
    .prepare(
      `SELECT id, name, email, email_verified, verify_code_hash, verify_expires_at, verify_attempts
       FROM users WHERE email = ?`
    )
    .get(cleanEmail);
  // Unknown or already-verified emails get the same answer as a wrong code.
  if (!row || Number(row.email_verified) === 1) {
    return NextResponse.json({ error: MESSAGES.incorrect }, { status: 400 });
  }

  const id = Number(row.id);
  const result = checkVerificationCode(
    id,
    {
      hash: row.verify_code_hash == null ? null : String(row.verify_code_hash),
      expiresAt: row.verify_expires_at == null ? null : Number(row.verify_expires_at),
      attempts: Number(row.verify_attempts ?? 0),
    },
    cleanCode
  );
  if (result !== "ok") {
    return NextResponse.json({ error: MESSAGES[result] }, { status: result === "too_many" ? 429 : 400 });
  }

  markEmailVerified(id);
  await startSession(id);
  return NextResponse.json({ user: toPublicUser(id, String(row.name), String(row.email)) });
}
