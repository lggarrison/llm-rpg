"use client";

import { useEffect, useState } from "react";
import { ArrowRight, ArrowLeft, KeyRound, LockKeyhole, Mail, LoaderCircle } from "lucide-react";
import dynamic from "next/dynamic";
import { Crest, Die } from "@/components/mark";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { api, explain } from "@/lib/client";

const Game = dynamic(() => import("@/components/game"), { loading: () => <Loading /> });

function Loading() {
  return (
    <div className="loading" role="status" aria-label="Opening Mistlock">
      <Die size={44} />
    </div>
  );
}

export default function Home() {
  const [account, setAccount] = useState<string | null>();
  const [email, setEmail] = useState("");
  const [code, setCode] = useState("");
  const [sent, setSent] = useState(false);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    let live = true;
    api<{ email: string | null }>("session")
      .then((data) => {
        if (live) setAccount(data.email);
      })
      .catch((e) => {
        if (live) {
          setError(explain(e));
          setAccount(null);
        }
      });
    return () => {
      live = false;
    };
  }, []);

  async function submit(action: "request" | "verify") {
    if (busy) return;
    setBusy(true);
    setError("");
    try {
      const data = await api<{ email?: string }>("session", { action, email: email.trim(), code });
      setCode("");
      if (action === "verify" && data.email) {
        setAccount(data.email);
        setEmail("");
        setSent(false);
      } else setSent(true);
    } catch (e) {
      setError(explain(e));
    } finally {
      setBusy(false);
    }
  }

  if (account === undefined) return <Loading />;
  if (account) return <Game email={account} onExit={() => setAccount(null)} />;
  return (
    <main className="entrance">
      <section className="login">
        <Crest />
        <h1>Mistlock</h1>
        <p className="tagline">
          {sent ? "Check your inbox" : "A solo D&D adventure with an AI Dungeon Master."}
        </p>
        {sent && (
          <p className="destination">
            If invited, you’ll receive a sign-in code at <strong>{email}</strong>.
          </p>
        )}
        <form
          onSubmit={(event) => {
            event.preventDefault();
            void submit(sent ? "verify" : "request");
          }}
        >
          <label htmlFor={sent ? "code" : "email"}>{sent ? "Sign-in code" : "Email address"}</label>
          <div className="entry">
            {sent ? <KeyRound size={18} aria-hidden /> : <Mail size={18} aria-hidden />}
            {sent ? (
              <Input
                key="code"
                id="code"
                readOnly={busy}
                className="code"
                autoFocus
                autoComplete="one-time-code"
                inputMode="numeric"
                pattern="[0-9]{6,10}"
                maxLength={10}
                value={code}
                onChange={(e) => setCode(e.target.value.replace(/\D/g, ""))}
                placeholder="Enter your code"
                required
              />
            ) : (
              <Input
                key="email"
                id="email"
                readOnly={busy}
                autoComplete="email"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                type="email"
                placeholder="you@example.com"
                required
                maxLength={254}
              />
            )}
          </div>
          {error && (
            <p className="error" role="alert">
              {error}
            </p>
          )}
          <Button type="submit" className="login-button w-full" disabled={busy}>
            {busy ? <LoaderCircle className="animate-spin" size={19} /> : null}
            {sent ? "Sign in" : "Send sign-in code"} {!busy && <ArrowRight size={18} />}
          </Button>
        </form>
        {sent ? (
          <div className="login-options">
            <Button
              size="sm"
              variant="ghost"
              disabled={busy}
              onClick={() => {
                setSent(false);
                setError("");
                setCode("");
              }}
            >
              <ArrowLeft size={15} />
              Change email
            </Button>
            <Button
              size="sm"
              variant="ghost"
              disabled={busy}
              onClick={() => void submit("request")}
            >
              Resend code
            </Button>
          </div>
        ) : (
          <p className="notice">
            <LockKeyhole size={14} aria-hidden /> Invite only
          </p>
        )}
      </section>
    </main>
  );
}
