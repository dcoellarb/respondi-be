# Etapa 1: Avisos

Parte del [plan general](0_plan-general.md).

**Estado:** terminada y en producción (diciembre de 2026), para todas las cuentas. La comparten v1 y v2: en v2 se suman tipos de aviso nuevos (pedidos, reservas, cambios) en las etapas 4, 5 y 6.

## Objetivo

Que el dueño sepa, en el momento, qué conversaciones necesitan una persona y pueda abrirlas con un toque. Hoy, cuando el bot no sabe responder, el cliente recibe "pronto te responderemos" y nadie se entera. En los chats del 22 de diciembre, la respuesta humana llegó unos 40 minutos después.

## Qué genera un aviso

| Motivo | Color | Cuándo | Cómo se detecta |
|---|---|---|---|
| **Quiere comprar o reservar** | Verde | "Lo quiero, ¿cómo pago?", "Quiero inscribirme", "¿Tienen cupo mañana a las 7? Quiero ir" | Clasificador. Estricto: solo intención explícita de comprar, pagar o reservar. "¿Cuánto cuesta?" no cuenta. Es la base de las etapas 4 (Ventas) y 5 (Reservas) |
| **Pide algo especial** | Azul | "Necesito 30 camisetas para mi empresa", "¿Hacen precio por mayor?", "¿Pueden hacerlo a medida?" | Clasificador: pedidos por mayor, a medida o cotizaciones especiales |
| **Cliente molesto o reclamo** | Rojo | "Me llegó mal el pedido", "Nadie me responde" | Clasificador |
| **Pidió hablar con una persona** | Naranja | "Quiero hablar con alguien", "¿Me atiende un asesor?" | Clasificador |
| **No supo responder** | Gris | El bot envió el mensaje de "no tengo la información", o lo omitió por repetido | Ya existe: resultados `fallback_sent` y `fallback_skipped` del pipeline |

El clasificador devuelve **un** motivo de atención por mensaje (o ninguno). Si un mismo cliente acumula varios, el aviso muestra todos.

Avisos de la cuenta (uno por día como máximo, no por chat):
- **Límite de mensajes del plan alcanzado:** el bot dejó de responder.
- **Sin plan activo:** el bot no responde.

Nunca se crean avisos desde el simulador ni desde el demo del landing.

## Un aviso por cliente

- Como máximo **un aviso abierto por cliente y canal**. Si el mismo cliente genera otro motivo, se suma al aviso existente y se actualiza la hora.
- Si el aviso ya estaba atendido y el cliente vuelve a necesitar atención, se reabre.

## Cuándo se cierra

- **Automático:** cuando el dueño responde a mano en ese chat. Para WhatsApp ya se detecta (las respuestas del dueño desde la app pausan al bot una hora). Para Instagram y Messenger hay que confirmar si Meta nos envía los mensajes del negocio de la misma forma.
- **Manual:** botón "Marcar como atendido".
- **Vencimiento:** a los 7 días sin actividad se borra solo (decidido).

## Qué se guarda (y qué no)

Se guarda, como máximo 7 días:
- Canal y el identificador del cliente (teléfono en WhatsApp, ID de Meta en Instagram y Messenger).
- Nombre del cliente si Meta lo envía (WhatsApp manda el nombre de perfil en cada mensaje).
- Motivos, horas, estado y cuántas veces se repitió.
- **Tema**, siempre estructurado y nunca texto libre:
  - Una categoría de una lista fija: precios, horarios, ubicación, productos y servicios, pagos, envíos, reservas, políticas u otro.
  - Los productos, servicios o planes **del catálogo del negocio** que se mencionaron, tomados de sus propios datos (se valida contra el catálogo y se descarta cualquier nombre que no exista ahí).

**No se guarda el texto de los mensajes ni un resumen libre.** Un resumen guardado 7 días sería guardar parte de la conversación y podría incluir datos sensibles del cliente. Mientras dure la memoria de la conversación (una hora después del último mensaje), el panel puede mostrarla. Después, el aviso queda sin el texto. Así se mantiene la promesa de "no guardamos tus conversaciones".

Hay que actualizar la **política de privacidad** para mencionar que, para los avisos, guardamos hasta 7 días el identificador y el nombre del cliente, el motivo y el tema.

Ejemplo de aviso:

> 🟢 **Quiere comprar** · María · WhatsApp · hace 10 min
> Sobre: *Plan Fortaleza*, *Clase de prueba*
> [Abrir chat] [Marcar como atendido]

## Abrir el chat (deep links)

| Canal | Link | Estado |
|---|---|---|
| WhatsApp | `https://wa.me/<número del cliente>` | Abre el chat con ese cliente en la app de WhatsApp Business del dueño o en WhatsApp Web. Probar en Android y iPhone cuando el dueño tiene también WhatsApp personal |
| Instagram | `https://ig.me/m/<usuario>` | Meta no nos da el usuario, sino un ID. Hay que pedirlo a la API al crear el aviso. Confirmar el permiso |
| Messenger | Bandeja de Meta Business Suite | No hay link directo confiable a un chat. Se abre la bandeja y el aviso muestra el nombre del cliente. Confirmar si la API nos da el nombre |

## Cómo se entera el dueño

Solo por la pantalla **"Avisos"** de su cuenta, con un contador en el menú. No enviamos correos ni mensajes al dueño: él es responsable de entrar al panel y actualizarlo cuando lo necesite. El panel está pensado primero para celular.

## Diseño técnico

### Backend

- **Datos (DynamoDB, misma tabla):** `PK = ACC#{accountId}`, `SK = ALERT#{canal}#{clienteKey}`. La clave hace natural "un aviso por cliente y canal". Campos: `reasons`, `topics` (categorías), `items` (nombres del catálogo), `status` (`open` | `resolved`), `customerName`, `firstAt`, `lastAt`, `count`, `resolvedAt`, `resolvedBy` (`owner_reply` | `manual`) y `expiresAt` (TTL a 7 días, el mismo atributo que ya usa la memoria de conversaciones).
- **Avisos de la cuenta:** `SK = ALERT#account#{motivo}#{fecha}`.
- **Pipeline:** después de decidir la respuesta, si aplica un motivo, hace un upsert del aviso. Si falla, se registra en el log y **nunca bloquea la respuesta al cliente**.
- **Clasificador:** agregar `attention` (`none` | `purchase_intent` | `special_request` | `complaint` | `wants_human`) y `topic` (lista fija), con tests y la batería de conversaciones.
- **Redactor de respuestas:** agregar `mentionedItems`, con los nombres de productos, servicios o planes del contexto que se mencionaron. El código conserva solo los que coinciden con el catálogo. No agrega llamadas a la IA.
- **API (con su OpenAPI):**
  - `GET /account/alerts?status=open` — lista y contador.
  - `POST /account/alerts/{id}/resolve` — marcar como atendido.
  - `GET /account/alerts/{id}/conversation` — memoria de la conversación si todavía existe; si no, vacío.

### Frontend

- **Menú reorganizado:**
  - **Avisos** (`/cuenta/avisos`): entrada directa del menú, no una sección, con un **badge con el número de avisos sin atender**. El número baja cuando un aviso se atiende (a mano o porque el dueño respondió).
  - **Configuración:** sección que agrupa las opciones actuales: Datos del negocio, Productos y servicios, Direcciones y horarios, Preguntas frecuentes, Suscripción y Conexiones.
- Cada aviso es una tarjeta con:
  - Ícono del canal, nombre o número del cliente y hace cuánto.
  - Etiquetas del motivo con su color: "Quiere comprar", "Pide algo especial", "Reclamo", "Pidió una persona", "No supo responder".
  - El tema: categoría y productos del catálogo ("Sobre: Plan Fortaleza").
  - Botón **"Abrir chat"** (deep link) y botón **"Marcar como atendido"**.
  - "Ver conversación", mientras la memoria siga disponible.
- Botón **"Actualizar"** para traer los avisos nuevos. También se actualiza al entrar a la sección y al volver a la pestaña. No hay actualización automática en segundo plano.

### Analítica (PostHog, sin datos personales)

- `alert_created`: motivo y canal.
- `alert_resolved`: cómo se cerró y minutos hasta cerrarse.
- `alert_link_opened`: canal.

Con esto se puede medir cuánto tarda el dueño en atender y cuántos avisos quedan sin atender.

## Fuera de esta etapa

- Responder desde el panel de Respondí. El dueño contesta en sus apps de siempre.
- Guardar el historial de los chats.
- Avisar al dueño fuera del panel: correos, mensajes de WhatsApp o notificaciones push.

## Plan de trabajo

| Paso | Qué | Estimado |
|---|---|---|
| 1 | Datos y API de avisos, upsert desde el pipeline, cierre por respuesta del dueño en WhatsApp, tests | 3–4 días |
| 2 | Clasificador (`attention`, `topic`), `mentionedItems` en el redactor, tests y batería de conversaciones | 2–3 días |
| 3 | Pantalla `/cuenta/avisos`, menú reorganizado (Avisos + Configuración), badge y deep links | 3–4 días |
| 4 | Instagram y Messenger: usuario o nombre del cliente y cierre automático, si Meta lo permite | 2 días |
| 5 | Política de privacidad, analítica, pruebas en celulares y deploy | 1–2 días |

Total: unas **2 semanas**.

## Decisiones

- **Menú:** "Avisos" como entrada directa con badge, y "Configuración" con las opciones actuales.
- **Vencimiento:** 7 días.
- **Motivos:** quiere comprar, pide algo especial, reclamo, pidió una persona y no supo responder. Más los avisos de la cuenta (límite del plan, sin plan).
- **Contexto:** tema estructurado (categoría + productos del catálogo), sin resumen libre. La promesa de "no guardamos tus conversaciones" no cambia.
