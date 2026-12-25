# Etapa 6: Postventa

Parte del [plan general](0_plan-general.md). Depende de [Ventas](4_ventas.md). Diseño de la habilidad en [`skills/after-sales.md`](../ai-engineering-v2/skills/after-sales.md).

## Objetivo

Que el asistente atienda al cliente después de la compra: el estado de su pedido, cambios de talla y devoluciones, según las políticas del negocio. Las decisiones siempre las toma el dueño.

## Alcance

### 1. Habilidad Postventa

- **Instrucciones** de [`skills/after-sales.md`](../ai-engineering-v2/skills/after-sales.md).
- **Herramientas:** `get_my_orders`, `request_change_or_return` ([`03-tool-contracts.md`](../ai-engineering-v2/03-tool-contracts.md)).
- **Router:** aprende a elegir Postventa cuando el cliente pregunta por un pedido suyo.

### 2. Políticas del negocio

El dueño carga sus políticas de cambios, devoluciones y envío en un lugar estructurado (plazos, condiciones), no en FAQs, para que el asistente las aplique igual siempre.

### 3. Solicitudes de cambio o devolución

- Estado: pendiente del dueño → aprobada o rechazada.
- El asistente abre la solicitud después de que el cliente confirma, y nunca promete el resultado.
- Detalle en [`02-state-model.md`](../ai-engineering-v2/02-state-model.md).

### 4. Mensajes proactivos (opcional)

Avisar "tu pedido salió" a un cliente que no escribió en las últimas 24 horas requiere **plantillas de Meta** aprobadas y pagadas por mensaje.
- Opcional por negocio.
- El costo se refleja en el plan.
- Mientras no exista, el dueño avisa a mano desde el chat.

## Endpoints

| Ruta | Para qué |
|---|---|
| `GET/PUT /api/v2/account/policies` | Políticas de cambios, devoluciones y envío |
| `GET /api/v2/account/returns` | Solicitudes de cambio o devolución |
| `POST /api/v2/account/returns/{requestId}/status` | Aprobar o rechazar |
| `GET/PUT /api/v2/account/skills/after-sales` | Activar Postventa |

## Frontend

- **Pestaña "Cambios y devoluciones"** dentro de la pantalla Pedidos, solo con el flag. Lista de solicitudes, detalle con el pedido relacionado, y acciones para aprobar o rechazar (abre el chat con el texto listo).
- **Políticas:** una sección en Habilidades (Postventa) o en Datos del negocio para cuentas v2.
- **Avisos:** tipo nuevo "Solicitud de cambio o devolución". Es un cambio chico: condición dentro de la pantalla existente.

## Evals

Los escenarios de [`skills/after-sales.md`](../ai-engineering-v2/skills/after-sales.md):

- "¿Dónde está mi pedido?"
- Varios pedidos.
- Cambio dentro de la política.
- Devolución fuera de la política.
- Cliente sin pedidos.
- Cliente enojado.

## Medición

- Solicitudes abiertas, aprobadas y rechazadas, y tiempo hasta la decisión del dueño.
- Preguntas de estado resueltas sin intervención del dueño.

## Plan de trabajo

| # | Tarea | Esfuerzo |
|---|---|---|
| 1 | Políticas estructuradas | 2–3 días |
| 2 | Estado y herramientas de Postventa | 3–4 días |
| 3 | Instrucciones de la habilidad y router | 2 días |
| 4 | Endpoints | 2–3 días |
| 5 | Pestaña en Pedidos, políticas y Avisos | 3–4 días |
| 6 | Evals | 2 días |
| 7 | Plantillas de Meta (opcional) | 3–5 días |

## Criterios de salida

- El asistente responde el estado real de los pedidos y abre solicitudes correctas en todos los escenarios de evals.
- Ninguna promesa de reembolso o cambio sin aprobación del dueño.
