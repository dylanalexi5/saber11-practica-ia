# Saber 11 · práctica con IA

[![ci](https://github.com/dylanalexi5/saber11-practica-ia/actions/workflows/ci.yml/badge.svg)](https://github.com/dylanalexi5/saber11-practica-ia/actions/workflows/ci.yml)

App móvil para practicar el examen **Saber 11 del ICFES** por prueba, competencia y tema, con simulacros cronometrados, repaso de errores y un tutor con IA que explica por qué una respuesta es correcta. Funciona también sin internet.

> Este repositorio trae **solo el código**. El banco de preguntas no se publica: sale de los cuadernillos del ICFES, que permiten uso académico sin lucro pero no compilarlos ni adaptarlos sin autorización. Los cuadernillos son públicos; con ellos y los scripts de `scripts/` cualquiera puede generar su propio banco en local.

## Qué hace
- **Ingesta determinista de PDF, sin IA:** PyMuPDF y Pydantic sacan enunciados, opciones, tablas, figuras y claves; lo que el texto no resuelve queda marcado para revisión humana.
- **Las claves nunca se inventan:** cada pregunta lleva su estado (`oficial`, `ia_consenso`, `ia_dudosa`, `pendiente`) y solo las dos primeras llegan a la práctica.
- **Procedencia en cada pregunta:** archivo, página y recorte del original, con la atribución al ICFES visible.
- **Tutor con RAG:** Groq primero y Gemini de respaldo, con búsqueda por similitud en Postgres (`pgvector`).
- **Modo sin internet:** descarga del paquete con barra de progreso, motor y corrección locales en IndexedDB, y cola de sincronización al volver la conexión. Se empaqueta como app Android (TWA).
- **Repaso espaciado** de errores y simulacros con los pesos oficiales de la guía del examen.

## Stack
Next.js 16 (App Router) · React 19 · TypeScript estricto · Tailwind 4 · Supabase (Postgres, pgvector, Storage) · KaTeX · Python (PyMuPDF, Pydantic v2) · despliegue en Vercel.

## Estructura
```
web/          app Next.js: páginas, API routes y lógica en web/lib (con pruebas)
scripts/      ingesta offline: render, parseo, claves, recortes, QA, siembra y respaldos
migrations/   esquema SQL numerado
data/         taxonomía oficial y parámetros del examen
```

## Correr en local
```bash
cp env.example web/.env.local   # completar Supabase, Groq/Gemini y el passcode
cd web && npm install && npm run dev
npm test                         # 127 pruebas; la que cruza claves con data/staging se omite sin el banco
npm run typecheck && npm run lint
cd .. && pip install -r scripts/requirements.txt && python -m pytest scripts   # pruebas de la ingesta
```

GitHub Actions corre las pruebas, los tipos, el lint y el build de la app, y las pruebas de la ingesta, en cada push y pull request.

## Licencia
El código es MIT ([LICENSE](LICENSE)). La licencia no cubre las preguntas, imágenes ni marcas del ICFES, que no están en este repositorio.

Proyecto de [Dylan Rivera](https://github.com/dylanalexi5). Preguntas y marcas: © ICFES; este repositorio no incluye su contenido.
