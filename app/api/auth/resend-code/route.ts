import { NextResponse } from "next/server";
import { db } from "@/lib/db";
import { SEND_FAILED_MESSAGE, sendVerificationCode } from "@/lib/verification";

export async function POST(req: Request) {
  const { email } = await req.json().catch(() => ({}));
  const cleanEmail = String(email ?? "").trim().toLowerCase();

  const row = db.prepare("SELECT id, email, email_verified FROM users WHERE email = ?").get(cleanEmail);
  // Unknown and already-verified emails get the same generic OK, so this can't reveal who is registered.
  if (!row || Number(row.email_verified) === 1) {
    return NextResponse.json({ ok: true, resendIn: 60 });
  }

  const sent = await sendVerificationCode(Number(row.id), String(row.email));
  if (sent.status === "failed") {
    return NextResponse.json({ error: SEND_FAILED_MESSAGE }, { status: 502 });
  }
  if (sent.status === "cooldown") {
    return NextResponse.json(
      { error: `Please wait ${sent.resendIn} seconds before requesting a new code.`, resendIn: sent.resendIn },
      { status: 429 }
    );
  }
  return NextResponse.json({ ok: true, resendIn: sent.resendIn });
}
