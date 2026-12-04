import { NextResponse } from "next/server";
import { db } from "@/lib/db";
import { hashPassword } from "@/lib/auth";
import { SEND_FAILED_MESSAGE, sendVerificationCode } from "@/lib/verification";

export async function POST(req: Request) {
  const { name, email, password } = await req.json().catch(() => ({}));
  const cleanName = String(name ?? "").trim();
  const cleanEmail = String(email ?? "").trim().toLowerCase();
  const pass = String(password ?? "");

  if (!cleanName || !cleanEmail || !pass) {
    return NextResponse.json({ error: "Name, email and password are required." }, { status: 400 });
  }
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(cleanEmail)) {
    return NextResponse.json({ error: "Please enter a valid email address." }, { status: 400 });
  }
  if (pass.length < 6) {
    return NextResponse.json({ error: "Password must be at least 6 characters." }, { status: 400 });
  }

  let id: number;
  const existing = db.prepare("SELECT id, email_verified FROM users WHERE email = ?").get(cleanEmail);
  if (existing && Number(existing.email_verified) === 1) {
    return NextResponse.json({ error: "An account with this email already exists. Please log in." }, { status: 409 });
  }
  if (existing) {
    // Signed up before but never verified: whoever signs up now gets the code, with the name and
    // password they just chose. The account only becomes usable once the code from the inbox is entered.
    id = Number(existing.id);
    db.prepare("UPDATE users SET name = ?, password_hash = ? WHERE id = ?").run(cleanName, hashPassword(pass), id);
  } else {
    const { lastInsertRowid } = db
      .prepare("INSERT INTO users (name, email, password_hash, email_verified) VALUES (?, ?, ?, 0)")
      .run(cleanName, cleanEmail, hashPassword(pass));
    id = Number(lastInsertRowid);
  }

  // No session until the email is verified (see /api/auth/verify).
  const sent = await sendVerificationCode(id, cleanEmail);
  if (sent.status === "failed") {
    return NextResponse.json({ error: SEND_FAILED_MESSAGE }, { status: 502 });
  }
  return NextResponse.json({ needsVerification: true, email: cleanEmail, resendIn: sent.resendIn });
}
