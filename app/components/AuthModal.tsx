"use client";
import { useEffect, useRef, useState } from "react";

export interface User {
  id: number;
  name: string;
  email: string;
  isAdmin?: boolean;
}

interface Props {
  onAuthenticated: (user: User) => void;
  onCancel: () => void;
  /** Heading on the log-in tab, e.g. "Log in to save your plan". */
  title?: string;
  subtitle?: string;
  cancelLabel?: string;
}

export default function AuthModal({
  onAuthenticated,
  onCancel,
  title = "Log in to BongoPrompt",
  subtitle = "Log in to save trips and register as a guide.",
  cancelLabel = "Close",
}: Props) {
  const [mode, setMode] = useState<"login" | "signup" | "verify" | "forgot">("login");
  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(false);

  // "Verify your email" step, shown after sign-up or a log-in with an unverified email.
  const [verifyEmail, setVerifyEmail] = useState("");
  const [cameFrom, setCameFrom] = useState<"login" | "signup">("signup");
  const [code, setCode] = useState("");
  const [resendIn, setResendIn] = useState(0);
  const [notice, setNotice] = useState("");
  const codeRef = useRef<HTMLInputElement>(null);

  // "Forgot password": first the email, then the emailed code and a new password.
  const [forgotStep, setForgotStep] = useState<"email" | "reset">("email");
  const [newPassword, setNewPassword] = useState("");

  useEffect(() => {
    if (mode === "verify" || (mode === "forgot" && forgotStep === "reset")) codeRef.current?.focus();
  }, [mode, forgotStep]);

  // Resend countdown, one tick per second.
  useEffect(() => {
    if (resendIn <= 0) return;
    const t = setTimeout(() => setResendIn((s) => s - 1), 1000);
    return () => clearTimeout(t);
  }, [resendIn]);

  const switchMode = (next: "login" | "signup") => {
    setMode(next);
    setError("");
    setNotice("");
  };

  const postJson = async (url: string, body: unknown) => {
    const res = await fetch(url, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    });
    return { res, data: await res.json() };
  };

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (mode === "verify") return verify();
    if (mode === "forgot") return forgotStep === "email" ? requestResetCode() : resetPassword();
    setError("");
    setNotice("");
    setLoading(true);
    try {
      const { res, data } = await postJson(
        `/api/auth/${mode}`,
        mode === "signup" ? { name, email, password } : { email, password }
      );
      if (!res.ok) {
        setError(data.error || "Something went wrong. Please try again.");
        return;
      }
      if (data.needsVerification) {
        setCameFrom(mode);
        setVerifyEmail(data.email);
        setCode("");
        setNotice("");
        setResendIn(Number(data.resendIn) || 60);
        setMode("verify");
        return;
      }
      onAuthenticated(data.user);
    } catch {
      setError("Could not reach the server. Please try again.");
    } finally {
      setLoading(false);
    }
  };

  const verify = async () => {
    setError("");
    setNotice("");
    setLoading(true);
    try {
      const { res, data } = await postJson("/api/auth/verify", { email: verifyEmail, code });
      if (!res.ok) {
        setError(data.error || "Something went wrong. Please try again.");
        codeRef.current?.focus();
        return;
      }
      onAuthenticated(data.user);
    } catch {
      setError("Could not reach the server. Please try again.");
    } finally {
      setLoading(false);
    }
  };

  const resend = async () => {
    setError("");
    setNotice("");
    setLoading(true);
    try {
      const { res, data } = await postJson("/api/auth/resend-code", { email: verifyEmail });
      if (data.resendIn) setResendIn(Number(data.resendIn));
      if (!res.ok) {
        setError(data.error || "Something went wrong. Please try again.");
        return;
      }
      setCode("");
      setNotice("We sent you a new code.");
      codeRef.current?.focus();
    } catch {
      setError("Could not reach the server. Please try again.");
    } finally {
      setLoading(false);
    }
  };

  const openForgot = () => {
    setForgotStep("email");
    setCode("");
    setNewPassword("");
    setResendIn(0);
    setMode("forgot");
    setError("");
    setNotice("");
  };

  /** Sends (or re-sends) a reset code. The answer is the same whether or not the email has an account. */
  const requestResetCode = async () => {
    setError("");
    setNotice("");
    setLoading(true);
    try {
      const { res, data } = await postJson("/api/auth/forgot-password", { email });
      if (!res.ok) {
        setError(data.error || "Something went wrong. Please try again.");
        return;
      }
      setCode("");
      setNotice(data.message);
      setResendIn(Number(data.resendIn) || 60);
      setForgotStep("reset");
      codeRef.current?.focus();
    } catch {
      setError("Could not reach the server. Please try again.");
    } finally {
      setLoading(false);
    }
  };

  const resetPassword = async () => {
    setError("");
    setNotice("");
    setLoading(true);
    try {
      const { res, data } = await postJson("/api/auth/reset-password", { email, code, password: newPassword });
      if (!res.ok) {
        setError(data.error || "Something went wrong. Please try again.");
        return;
      }
      // Back to log in with the email filled in.
      setCode("");
      setNewPassword("");
      setPassword("");
      setResendIn(0);
      switchMode("login");
      setNotice("Password changed. Please log in.");
    } catch {
      setError("Could not reach the server. Please try again.");
    } finally {
      setLoading(false);
    }
  };

  const goBackToEmail = () => {
    setCode("");
    setResendIn(0);
    switchMode(cameFrom);
  };

  const inputClass =
    "w-full px-4 py-3 rounded-xl border-2 border-slate-200 text-slate-800 placeholder-slate-400 focus:outline-none focus:border-purple-500 focus:ring-4 focus:ring-purple-500/20 transition-all";

  return (
    <div className="fixed inset-0 bg-black/70 backdrop-blur-sm flex items-center justify-center p-4 z-50 animate-in fade-in duration-200">
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="auth-title"
        className="bg-white rounded-3xl w-full max-w-md shadow-2xl overflow-hidden animate-in zoom-in-95 duration-300"
      >
        <div className="px-8 pt-8 pb-4 text-center">
          <div className="text-5xl mb-3">{mode === "verify" ? "📧" : mode === "forgot" ? "🔑" : "🔐"}</div>
          <h2 id="auth-title" className="text-2xl font-bold text-slate-800">
            {mode === "login"
              ? title
              : mode === "signup"
                ? "Create your account"
                : mode === "forgot"
                  ? "Reset your password"
                  : "Verify your email"}
          </h2>
          {mode === "forgot" ? (
            <p className="text-slate-500 text-sm mt-1">
              {forgotStep === "email" ? (
                "Enter your account email and we'll send you a 6-digit code."
              ) : (
                <>
                  Enter the code sent to <span className="font-semibold text-slate-700 break-all">{email}</span> and
                  choose a new password. Check your spam folder if you don&apos;t see it.
                </>
              )}
            </p>
          ) : mode === "verify" ? (
            <p className="text-slate-500 text-sm mt-1">
              We sent a 6-digit code to <span className="font-semibold text-slate-700 break-all">{verifyEmail}</span>.
              Check your spam folder if you don&apos;t see it.
            </p>
          ) : (
            <p className="text-slate-500 text-sm mt-1">{subtitle}</p>
          )}
        </div>

        {mode === "verify" ? (
          <form onSubmit={submit} className="px-8 pt-2 pb-6 space-y-4">
            <div>
              <label htmlFor="auth-code" className="block text-sm font-semibold text-slate-700 mb-1">Verification code</label>
              <input id="auth-code" ref={codeRef} type="text" inputMode="numeric" autoComplete="one-time-code"
                pattern="\d{6}" maxLength={6} required value={code}
                onChange={(e) => setCode(e.target.value.replace(/\D/g, "").slice(0, 6))}
                placeholder="123456" aria-invalid={error ? true : undefined}
                aria-describedby={error ? "auth-code-error" : undefined}
                className={`${inputClass} text-center text-2xl font-bold tracking-[0.5em]`} />
            </div>

            {error && (
              <p id="auth-code-error" role="alert" className="text-sm text-red-600 bg-red-50 border border-red-200 rounded-lg px-3 py-2">{error}</p>
            )}
            {notice && (
              <p role="status" className="text-sm text-green-700 bg-green-50 border border-green-200 rounded-lg px-3 py-2">{notice}</p>
            )}

            <button type="submit" disabled={loading || code.length !== 6}
              className="w-full bg-gradient-to-r from-blue-600 to-purple-600 hover:from-blue-700 hover:to-purple-700 text-white font-bold py-3 rounded-xl shadow-lg transition-all disabled:opacity-50">
              {loading ? "Please wait..." : "Verify"}
            </button>

            <p className="text-center text-sm text-slate-500">
              Didn&apos;t get it?{" "}
              <button type="button" onClick={resend} disabled={loading || resendIn > 0}
                className="text-purple-600 font-semibold hover:underline disabled:text-slate-400 disabled:no-underline disabled:cursor-not-allowed">
                {resendIn > 0 ? `Resend code in ${resendIn}s` : "Resend code"}
              </button>
            </p>

            <button type="button" onClick={goBackToEmail}
              className="w-full text-sm text-purple-600 hover:underline font-semibold">
              Use a different email
            </button>

            <button type="button" onClick={onCancel}
              className="w-full text-sm text-slate-500 hover:text-slate-700 font-semibold">
              {cancelLabel}
            </button>
          </form>
        ) : mode === "forgot" ? (
          <form onSubmit={submit} className="px-8 pt-2 pb-6 space-y-4">
            {forgotStep === "email" ? (
              <div>
                <label htmlFor="auth-forgot-email" className="block text-sm font-semibold text-slate-700 mb-1">Email</label>
                <input id="auth-forgot-email" type="email" autoComplete="email" required autoFocus value={email}
                  onChange={(e) => setEmail(e.target.value)} placeholder="you@example.com" className={inputClass} />
              </div>
            ) : (
              <>
                <div>
                  <label htmlFor="auth-reset-code" className="block text-sm font-semibold text-slate-700 mb-1">Reset code</label>
                  <input id="auth-reset-code" ref={codeRef} type="text" inputMode="numeric" autoComplete="one-time-code"
                    pattern="\d{6}" maxLength={6} required value={code}
                    onChange={(e) => setCode(e.target.value.replace(/\D/g, "").slice(0, 6))}
                    placeholder="123456" aria-invalid={error ? true : undefined}
                    aria-describedby={error ? "auth-reset-error" : undefined}
                    className={`${inputClass} text-center text-2xl font-bold tracking-[0.5em]`} />
                </div>
                <div>
                  <label htmlFor="auth-new-password" className="block text-sm font-semibold text-slate-700 mb-1">New password</label>
                  <input id="auth-new-password" type="password" required minLength={6} autoComplete="new-password"
                    value={newPassword} onChange={(e) => setNewPassword(e.target.value)}
                    placeholder="At least 6 characters" className={inputClass} />
                </div>
              </>
            )}

            {error && (
              <p id="auth-reset-error" role="alert" className="text-sm text-red-600 bg-red-50 border border-red-200 rounded-lg px-3 py-2">{error}</p>
            )}
            {notice && (
              <p role="status" className="text-sm text-green-700 bg-green-50 border border-green-200 rounded-lg px-3 py-2">{notice}</p>
            )}

            <button type="submit"
              disabled={loading || (forgotStep === "reset" && (code.length !== 6 || newPassword.length < 6))}
              className="w-full bg-gradient-to-r from-blue-600 to-purple-600 hover:from-blue-700 hover:to-purple-700 text-white font-bold py-3 rounded-xl shadow-lg transition-all disabled:opacity-50">
              {loading ? "Please wait..." : forgotStep === "email" ? "Send code" : "Reset password"}
            </button>

            {forgotStep === "reset" && (
              <p className="text-center text-sm text-slate-500">
                Didn&apos;t get it?{" "}
                <button type="button" onClick={requestResetCode} disabled={loading || resendIn > 0}
                  className="text-purple-600 font-semibold hover:underline disabled:text-slate-400 disabled:no-underline disabled:cursor-not-allowed">
                  {resendIn > 0 ? `Resend code in ${resendIn}s` : "Resend code"}
                </button>
              </p>
            )}

            <button type="button" onClick={() => { setResendIn(0); switchMode("login"); }}
              className="w-full text-sm text-purple-600 hover:underline font-semibold">
              Back to log in
            </button>

            <button type="button" onClick={onCancel}
              className="w-full text-sm text-slate-500 hover:text-slate-700 font-semibold">
              {cancelLabel}
            </button>
          </form>
        ) : (
        <>
        {/* Tabs */}
        <div className="mx-8 grid grid-cols-2 bg-slate-100 rounded-xl p-1 text-sm font-bold">
          {(["login", "signup"] as const).map((m) => (
            <button
              key={m}
              type="button"
              onClick={() => switchMode(m)}
              className={`py-2 rounded-lg transition-all ${
                mode === m ? "bg-white text-purple-700 shadow" : "text-slate-500 hover:text-slate-700"
              }`}
            >
              {m === "login" ? "Log in" : "Create account"}
            </button>
          ))}
        </div>

        <form onSubmit={submit} className="px-8 py-6 space-y-4">
          {mode === "signup" && (
            <div>
              <label htmlFor="auth-name" className="block text-sm font-semibold text-slate-700 mb-1">Full name</label>
              <input id="auth-name" type="text" autoComplete="name" required value={name}
                onChange={(e) => setName(e.target.value)} placeholder="Your name" className={inputClass} />
            </div>
          )}
          <div>
            <label htmlFor="auth-email" className="block text-sm font-semibold text-slate-700 mb-1">Email</label>
            <input id="auth-email" type="email" autoComplete="email" required value={email}
              onChange={(e) => setEmail(e.target.value)} placeholder="you@example.com" className={inputClass} />
          </div>
          <div>
            <label htmlFor="auth-password" className="block text-sm font-semibold text-slate-700 mb-1">Password</label>
            <input id="auth-password" type="password" required minLength={mode === "signup" ? 6 : undefined}
              autoComplete={mode === "login" ? "current-password" : "new-password"} value={password}
              onChange={(e) => setPassword(e.target.value)}
              placeholder={mode === "signup" ? "At least 6 characters" : "Your password"} className={inputClass} />
            {mode === "login" && (
              <div className="text-right mt-1">
                <button type="button" onClick={openForgot} className="text-sm text-purple-600 font-semibold hover:underline">
                  Forgot password?
                </button>
              </div>
            )}
          </div>

          {error && (
            <p className="text-sm text-red-600 bg-red-50 border border-red-200 rounded-lg px-3 py-2">{error}</p>
          )}
          {notice && (
            <p role="status" className="text-sm text-green-700 bg-green-50 border border-green-200 rounded-lg px-3 py-2">{notice}</p>
          )}

          <button type="submit" disabled={loading}
            className="w-full bg-gradient-to-r from-blue-600 to-purple-600 hover:from-blue-700 hover:to-purple-700 text-white font-bold py-3 rounded-xl shadow-lg transition-all disabled:opacity-50">
            {loading ? "Please wait..." : mode === "login" ? "Log in" : "Create account"}
          </button>

          <p className="text-center text-sm text-slate-500">
            {mode === "login" ? "New to BongoPrompt? " : "Already have an account? "}
            <button type="button" onClick={() => switchMode(mode === "login" ? "signup" : "login")}
              className="text-purple-600 font-semibold hover:underline">
              {mode === "login" ? "Create an account" : "Log in"}
            </button>
          </p>

          <button type="button" onClick={onCancel}
            className="w-full text-sm text-slate-500 hover:text-slate-700 font-semibold">
            {cancelLabel}
          </button>
        </form>
        </>
        )}
      </div>
    </div>
  );
}
