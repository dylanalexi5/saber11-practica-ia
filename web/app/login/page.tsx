"use client";
import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { reiniciarAccesoSincronia } from "@/lib/sincronia";
import { Trazo } from "@/components/Ui";

const MENSAJE_SIN_RED = "Sin conexión no se puede comprobar el código. Conéctate a internet e inténtalo de nuevo.";

export default function Login() {
  const [err, setErr] = useState("");
  const [sinRed, setSinRed] = useState(false);
  const [entrando, setEntrando] = useState(false);
  const router = useRouter();

  useEffect(() => {
    const actualizar = () => {
      const offline = !navigator.onLine;
      setSinRed(offline);
      if (!offline) setErr((prev) => (prev === MENSAJE_SIN_RED ? "" : prev));
    };
    actualizar();
    window.addEventListener("online", actualizar);
    window.addEventListener("offline", actualizar);
    return () => {
      window.removeEventListener("online", actualizar);
      window.removeEventListener("offline", actualizar);
    };
  }, []);

  async function submit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const passcode = new FormData(e.currentTarget).get("passcode");
    setErr("");
    if (typeof navigator !== "undefined" && !navigator.onLine) {
      setSinRed(true);
      setErr(MENSAJE_SIN_RED);
      return;
    }
    setEntrando(true);
    const r = await fetch("/api/login", { method: "POST", body: JSON.stringify({ passcode }) }).catch(() => null);
    if (r?.ok) {
      reiniciarAccesoSincronia();
      router.replace("/");
      router.refresh();
      return;
    }
    setEntrando(false);
    if (!r) {
      setSinRed(true);
      setErr(MENSAJE_SIN_RED);
      return;
    }
    setSinRed(false);
    setErr("Código incorrecto");
  }
  const mensaje = err || (sinRed ? MENSAJE_SIN_RED : "");
  return (
    <main className="flex-1 w-full max-w-sm mx-auto flex flex-col items-center justify-center p-6 gap-5 text-center">
      <div className="w-full rounded-grande bg-portada text-white px-6 pt-6 overflow-hidden flex flex-col items-center">
        <h1 className="text-3xl font-extrabold">Práctica Saber 11</h1>
        <Trazo className="w-44 -mb-5" />
      </div>
      <form onSubmit={submit} className="w-full flex flex-col gap-4">
        <input name="passcode" type="password" aria-label="Código de acceso" autoFocus required placeholder="Código de acceso"
          autoComplete="current-password" aria-invalid={!!mensaje || undefined} aria-describedby="login-error"
          className={`campo text-center ${mensaje ? "campo-mal" : ""}`} />
        <button disabled={entrando} className="btn btn-uva">
          {entrando ? "Entrando…" : sinRed ? "Reintentar" : "Entrar"}
        </button>
        <p id="login-error" role="alert" className="min-h-6 font-semibold text-mal">{mensaje}</p>
      </form>
    </main>
  );
}
