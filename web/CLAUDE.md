# web/CLAUDE.md — App Next.js (móvil-primero)

Alcance: solo `web/`. Complementa el `CLAUDE.md` raíz; si hay conflicto, manda el raíz.

## Stack y despliegue
Next.js **16** (App Router) + React 19 + Tailwind 4 + TypeScript estricto. **Esta versión de Next tiene cambios incompatibles con lo que sé de memoria**: antes de escribir código lee la guía correspondiente en `node_modules/next/dist/docs/` (ver `AGENTS.md`). Una sola app; toda la lógica de servidor en `app/api/**/route.ts`. Vercel con *Root Directory* = `web`. No añadir un backend aparte.

## Estructura prevista
```
web/
├─ app/
│  ├─ (student)/            inicio, practica, simulacro, repaso, progreso, resultados/[id]
│  ├─ admin/review/         revisión de preguntas (rol admin)
│  └─ api/                  questions, sessions, answers, finish, review, report, chat, reports
├─ components/              QuestionCard, OptionCard, FigureZoom, Math, Timer, StimulusPanel…
├─ lib/                     llm.ts, supabase.ts (server-only), select.ts, srs.ts, scoring.ts, types.ts
├─ proxy.ts                 passcode de familia + rol admin (Next 16 renombró middleware)
├─ public/                  manifest.webmanifest, iconos
└─ ../env.example
```

## Reglas
1. **Lee solo de `questions_live`** (vista) — nunca de `questions` directamente en rutas de estudiante. Así no se sirve nada sin clave verificada ni revisión.
2. **La service key solo en el servidor** (`lib/supabase.ts` marcado `server-only`). Cero `NEXT_PUBLIC_` para secretos.
3. **La clave correcta no viaja al cliente antes de responder** en modo simulacro/práctica: `POST /api/answers` devuelve `is_correct` + explicación al contestar (práctica) o recién al cerrar (simulacro).
4. **Lógica pura con tests**: `select.ts`, `srs.ts`, `scoring.ts` sin dependencias de red; `node --test` como en el proyecto CNSC.
5. **Matemáticas con KaTeX** (`components/Math.tsx`); nunca mostrar `$…$` crudo. Entrada sospechosa ⇒ degradar a texto plano, no romper la pantalla.
6. **Figuras**: `next/image` con dimensiones conocidas, `alt` obligatorio, zoom táctil. Opciones pueden ser imagen.
7. **Móvil primero**: diseñar y verificar a 375×812; objetivos táctiles ≥ 44 px (opciones ≥ 56 px); sin scroll horizontal de página.
8. **Idempotencia y offline**: respuestas con `UNIQUE(session_id, question_id)`; cola local reintenta; nunca perder una respuesta por falta de red.
9. **Tipos**: sin `any` salvo justificación en comentario. Validación a mano estricta y segura para el body de cada API route.
10. **LLM**: solo vía `lib/llm.ts` (fallback Groq→Gemini). El tutor está acotado en mensajes y tamaño de historial.
11. Variables nuevas ⇒ `../env.example` actualizado en el mismo commit.

## Verificación antes de dar algo por terminado
`npm run build` limpio + `npm test` + probar el flujo en el navegador integrado a 375×812 (sin errores de consola, sin desbordes). Para cambios de UI, mirar la pantalla real, no solo los tipos.
