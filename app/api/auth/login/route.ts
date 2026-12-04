import { NextResponse } from "next/server";
import { db } from "@/lib/db";
import { startSession, toPublicUser, verifyPassword } from "@/lib/auth";
import { SEND_FAILED_MESSAGE, sendVerificationCode } from "@/lib/verification";

export async function POST(req: Request) {
  const { email, password } = await req.json().catch(() => ({}));
  const cleanEmail = String(email ?? "").trim().toLowerCase();
  const pass = String(password ?? "");

  const row = db
    .prepare("SELECT id, name, email, password_hash, email_verified FROM users WHERE email = ?")
    .get(cleanEmail);
  if (!row || !verifyPassword(pass, String(row.password_hash))) {
    return NextResponse.json({ error: "Incorrect email or password." }, { status: 401 });
  }

  const id = Number(row.id);
  if (Number(row.email_verified) !== 1) {
    // Right password, unverified email: send a fresh code (unless one went out in the last minute)
    // and let the dialog show the code step. No session yet.
    const sent = await sendVerificationCode(id, String(row.email));
    if (sent.status === "failed") {
      return NextResponse.json({ error: SEND_FAILED_MESSAGE }, { status: 502 });
    }
    return NextResponse.json({ needsVerification: true, email: String(row.email), resendIn: sent.resendIn });
  }

  await startSession(id);
  return NextResponse.json({ user: toPublicUser(id, String(row.name), String(row.email)) });
}
