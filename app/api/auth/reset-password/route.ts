import { NextResponse } from "next/server";
import { db } from "@/lib/db";
import { hashPassword } from "@/lib/auth";
import { CODE_ERROR_MESSAGES as MESSAGES, checkVerificationCode, storedCodeFromRow } from "@/lib/verification";

/**
 * Step 2 of "Forgot password": checks the emailed code and sets the new password.
 * The code works once. Every session of the account is signed out; the user then logs in again.
 */
export async function POST(req: Request) {
  const { email, code, password } = await req.json().catch(() => ({}));
  const cleanEmail = String(email ?? "").trim().toLowerCase();
  const cleanCode = String(code ?? "").replace(/\s/g, "");
  const pass = String(password ?? "");

  if (!/^\d{6}$/.test(cleanCode)) {
    return NextResponse.json({ error: "Please enter the 6-digit code from the email." }, { status: 400 });
  }
  if (pass.length < 6) {
    return NextResponse.json({ error: "Password must be at least 6 characters." }, { status: 400 });
  }

  const row = db
    .prepare("SELECT id, verify_code_hash, verify_expires_at, verify_attempts FROM users WHERE email = ?")
    .get(cleanEmail);
  // An unknown email gets the same answer as a wrong code.
  if (!row) return NextResponse.json({ error: MESSAGES.incorrect }, { status: 400 });

  const id = Number(row.id);
  const stored = storedCodeFromRow(row);
  const result = checkVerificationCode(id, stored, cleanCode);
  if (result !== "ok") {
    return NextResponse.json({ error: MESSAGES[result] }, { status: result === "too_many" ? 429 : 400 });
  }

  // Use the code up, set the password and sign out everywhere, all at once. The code hash in the WHERE
  // clause means a second request with the same code can't also succeed. The code was emailed to this
  // address, so the email counts as verified too.
  db.exec("BEGIN IMMEDIATE");
  try {
    const updated = db
      .prepare(
        `UPDATE users SET password_hash = ?, email_verified = 1, verify_code_hash = NULL, verify_expires_at = NULL,
         verify_attempts = 0, verify_sent_at = NULL WHERE id = ? AND verify_code_hash = ?`
      )
      .run(hashPassword(pass), id, stored.hash);
    if (Number(updated.changes) === 0) {
      db.exec("ROLLBACK");
      return NextResponse.json({ error: MESSAGES.expired }, { status: 400 });
    }
    db.prepare("DELETE FROM sessions WHERE user_id = ?").run(id);
    db.exec("COMMIT");
  } catch (err) {
    db.exec("ROLLBACK");
    throw err;
  }

  return NextResponse.json({ ok: true });
}
