import { after, NextResponse } from "next/server";
import { db } from "@/lib/db";
import { sendCode } from "@/lib/verification";

const SENT_MESSAGE = "If an account exists for this email, we've sent a code.";

/**
 * Step 1 of "Forgot password": emails a reset code if the address has an account.
 * Every valid address gets the same answer, at the same speed (the email goes out after the response),
 * so this can't be used to find out who is registered. Inside the 60-second cooldown nothing new is
 * sent and the earlier code stays valid.
 */
export async function POST(req: Request) {
  const { email } = await req.json().catch(() => ({}));
  const cleanEmail = String(email ?? "").trim().toLowerCase();

  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(cleanEmail)) {
    return NextResponse.json({ error: "Please enter a valid email address." }, { status: 400 });
  }

  const row = db.prepare("SELECT id, email FROM users WHERE email = ?").get(cleanEmail);
  if (row) {
    const id = Number(row.id);
    const to = String(row.email);
    after(async () => {
      const sent = await sendCode(id, to, "reset");
      if (sent.status === "failed") console.error(`[forgot-password] Reset code email to user ${id} failed.`);
    });
  }

  return NextResponse.json({ ok: true, message: SENT_MESSAGE, resendIn: 60 });
}
