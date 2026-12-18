"use client";
import { useSyncExternalStore } from "react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { Icono } from "@/components/Ui";
import { leer, suscribir } from "@/lib/datos";

const IR = [
  { href: "/", texto: "Inicio", icono: "casa" },
  { href: "/guia", texto: "Guía", icono: "libro" },
  { href: "/progreso", texto: "Progreso", icono: "barras" },
] as const;

const sinPerfil = () => leer<{ perfil: unknown }>("/api/perfil")?.perfil === null;

export function Nav() {
  const actual = usePathname();
  // Mientras no diga su nombre no hay a dónde ir
  const oculto = useSyncExternalStore(suscribir, sinPerfil, () => false);
  if (oculto) return null;
  return (
    <nav aria-label="Secciones" className="fixed bottom-0 inset-x-0 z-20 px-4 pb-[max(0.75rem,env(safe-area-inset-bottom))] pointer-events-none">
      <div className="papel pointer-events-auto mx-auto w-full max-w-sm p-1.5 grid grid-cols-3 gap-1.5 border-2 border-linea">
        {IR.map((x) => (
          <Link key={x.href} href={x.href} aria-current={x.href === actual ? "page" : undefined}
            className={`toca min-h-12 rounded-[19px] flex items-center justify-center gap-2 font-titulo font-semibold ${
              x.href === actual ? "bg-uva-fondo text-enlace" : "text-tinta-2"
            }`}>
            <Icono n={x.icono} /> {x.texto}
          </Link>
        ))}
      </div>
    </nav>
  );
}
