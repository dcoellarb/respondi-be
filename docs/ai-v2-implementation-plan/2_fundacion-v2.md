# Etapa 2: Fundación v2

Parte del [plan general](0_plan-general.md). Arquitectura en [`../ai-engineering-v2/`](../ai-engineering-v2/index.md).

## Objetivo

Dejar todo listo para construir v2 al lado de v1: el flag por cuenta, los endpoints `/v2`, el nuevo flujo con la habilidad Recepción funcionando **igual que hoy**, y las herramientas para medir y probar. Al terminar, una cuenta con el flag no nota ninguna diferencia, pero ya corre sobre v2.

## Alcance

### 1. Feature flag por cuenta

- **Dónde vive:** un campo `features.aiV2` en el perfil de la cuenta (el mismo item que hoy guarda el plan). Es la única fuente de verdad para el backend y el frontend.
- **Quién lo cambia:** solo Respondí, con un script (como hoy se ajustan los planes). El usuario no puede activarlo.
- **Cómo lo ve el frontend:** `GET /api/account` devuelve `features: { aiV2: boolean }`.
- **Cómo lo usa el backend:**
  - El webhook decide si un mensaje va al flujo v1 o v2.
  - Los endpoints `/api/v2/...` responden 403 `FEATURE_DISABLED` a cuentas sin el flag.
- **Medición:** el flag se envía como propiedad del grupo de negocio en PostHog, para comparar v1 y v2.

### 2. Endpoints `/v2`

| Ruta | Para qué |
|---|---|
| `POST /api/v2/webhooks/meta` | Flujo v2 directo, para el simulador y pruebas. Misma forma de payload que hoy (`isSimulation`, `startClean`) |
| `GET /api/v2/webhooks/meta` | Verificación de Meta, por si más adelante se usa como URL propia |
| `/api/v2/account/...` | Endpoints nuevos de cada etapa (habilidades, inventario, pedidos, agenda) |

Convenciones:
- Lo que no cambia en v2 se sigue usando desde las rutas actuales (por ejemplo, `/api/account/faqs`). No se duplican endpoints sin motivo.
- La especificación OpenAPI incluye los endpoints `/v2` con su propia etiqueta, y el frontend regenera los tipos como hoy.

### 3. Despacho en el webhook actual

Meta solo llama a `/api/webhooks/meta`. Ese handler:

1. Ejecuta los controles que comparten v1 y v2: firma de Meta, deduplicación, identificar la cuenta.
2. Lee `features.aiV2` de la cuenta.
3. Pasa el mensaje al flujo v1 (sin cambios) o al flujo v2.

Es el **único** cambio en el código de v1, y está cubierto por pruebas que verifican que sin el flag todo sigue igual.

### 4. Organización del código

- **v1 queda donde está** (`src/lambdas/utils/messaging/`). Se le siguen haciendo arreglos y mejoras.
- **v2 en su propia carpeta** (por ejemplo, `src/lambdas/utils/ai-v2/`), con la estructura de la arquitectura:
  - `guardrails/`
  - `routing/`
  - `agent/`
  - `skills/` (una carpeta por habilidad: instrucciones, herramientas, evals)
  - `state/`
  - `post-processing/`
- **Código compartido:** el envío por canal, la memoria de una hora, los avisos, los adaptadores de WhatsApp, Messenger e Instagram y el acceso a datos se reutilizan. Un arreglo en código compartido beneficia a las dos versiones y debe pasar las pruebas de ambas.
- **Lambdas nuevas** para los endpoints `/v2`, registradas en el stack como las actuales.

### 5. Flujo v2 con Recepción

Implementar los cuatro pasos de [`01-architecture.md`](../ai-engineering-v2/01-architecture.md):

- **Controles de entrada:** las reglas de negocio actuales. El control de acceso por habilidad (1.3) se deja listo con solo Recepción habilitada. Las reglas de contenido (1.2) quedan como un paso vacío, listo para la etapa 4.
- **Routing:** memoria más clasificación. La clasificación devuelve la habilidad, que por ahora siempre es `reception`.
- **Agent execution:** la habilidad Recepción, con carga de contexto y generación de la respuesta. Usa las mismas instrucciones que v1.
- **Post-procesamiento:** envío, memoria, medición de uso y avisos, como hoy. La actualización de estado queda lista y vacía.

**Criterio de salida:** con la misma batería de mensajes, v2 responde igual de bien que v1.

### 6. Evals

- Pasar la batería actual de regresión (39 mensajes) a un formato repetible en el repo, que se pueda correr contra v1 o v2.
- Agregar comprobaciones automáticas donde se pueda (idioma, condiciones de precio, ninguna mención a "FAQ", abstención).
- Comparar v1 y v2 lado a lado antes de activar el flag a cualquier cuenta.
- Detalle en [`04-evals.md`](../ai-engineering-v2/04-evals.md).

### 7. Medición

- `message_processed` incluye `ai_version` (`v1` o `v2`) y, en v2, `skill`.
- Latencia por paso y tokens por mensaje en v2, como base para comparar costos.
- Detalle en [`07-observability.md`](../ai-engineering-v2/07-observability.md).

### 8. Cuentas demo

- Mantener el gimnasio demo y crear una tienda demo y una clínica demo, con datos estables para los evals de las próximas etapas.
- Las tres con el flag `aiV2` activo.

## Frontend

### Cómo funciona el flag en el frontend

- Un hook `useFeature("aiV2")` lee el flag desde la cuenta, sin otra fuente.
- **Menú:** las entradas de v2 solo aparecen con el flag.
- **Rutas de v2:** si una cuenta sin el flag entra a una pantalla de v2 (por ejemplo, desde un enlace), se la redirige al inicio.
- **Simulador:** con el flag llama a `/api/v2/webhooks/meta`; sin el flag sigue llamando a `/api/webhooks/meta`.

### Pantalla nueva o condición en la existente

| Caso | Decisión |
|---|---|
| El cambio es chico y no cambia el propósito de la pantalla (un campo, una tarjeta, un tipo de aviso nuevo) | Condición con el flag dentro de la pantalla existente |
| La pantalla de v2 tiene otro modelo de datos o otro flujo (productos con variantes, agenda) | **Pantalla nueva**, en su propia ruta, que reemplaza a la existente en el menú para cuentas v2 |
| Pantallas totalmente nuevas (Pedidos, Agenda, Habilidades) | Pantalla nueva |

Regla práctica: si la pantalla existente terminaría con más de dos o tres bloques `if (aiV2)`, es mejor una pantalla nueva. Así la pantalla de v1 sigue simple y se puede borrar entera cuando se retire v1.

### Cambios de esta etapa

- `useFeature` y el campo `features` en los tipos de la cuenta.
- El simulador elige el endpoint según el flag.
- **Pantalla nueva "Habilidades"** (`/cuenta/habilidades`), solo con el flag: muestra qué habilidades tiene el asistente. En esta etapa solo Recepción, activa. Sirve de base para activar Ventas y Reservas, y para configurar la intensidad de venta.
- Etiqueta discreta en el menú o el inicio que indique que la cuenta usa la versión nueva (útil para soporte y pilotos).

## Fuera de esta etapa

- Las habilidades Ventas, Reservas y Postventa.
- Reglas de contenido reales (1.2).
- Cambiar el modelo de la respuesta.

## Plan de trabajo

| # | Tarea | Esfuerzo |
|---|---|---|
| 1 | Flag en el perfil, script para activarlo, `features` en `GET /api/account` | 1–2 días |
| 2 | Despacho en el webhook actual, con pruebas de que v1 no cambia | 1–2 días |
| 3 | Estructura de código v2 y Lambdas `/api/v2/webhooks/meta` | 2–3 días |
| 4 | Flujo v2 con Recepción (paridad con v1) | 3–4 días |
| 5 | Batería de evals repetible, comparación v1 contra v2 | 2–3 días |
| 6 | Medición (`ai_version`, `skill`, latencias, tokens) | 1 día |
| 7 | Frontend: `useFeature`, simulador v2, pantalla Habilidades | 2–3 días |
| 8 | Cuentas demo con datos estables | 1–2 días |

## Criterios de salida

- Una cuenta con el flag recibe respuestas de v2 de la misma calidad que v1 en toda la batería.
- Las cuentas sin el flag no notan ningún cambio, y todas las pruebas de v1 siguen pasando.
- Se puede activar y desactivar el flag de una cuenta sin desplegar.
