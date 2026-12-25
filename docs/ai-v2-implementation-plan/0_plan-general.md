# Plan general: Respondí AI v2

Hoy Respondí contesta preguntas con la información que carga cada negocio. Este plan lo convierte en un asistente que también **vende**, **agenda** y **atiende la postventa**, según la arquitectura de [`../ai-engineering-v2/`](../ai-engineering-v2/index.md): un solo agente con **habilidades** (Recepción, Ventas, Reservas, Postventa) y **estado** (carritos, reservas, pedidos, citas).

Cada etapa sirve por sí sola y prepara la siguiente.

## Cómo se construye: v2 en paralelo a v1

v2 se construye **al lado** de la versión actual, sin reemplazarla hasta que esté probada.

- **v1 sigue viva.** El flujo actual se mantiene en producción para todos los clientes, y se le siguen corrigiendo bugs y haciendo mejoras mientras se construye v2.
- **Endpoints `/v2`.** Lo nuevo vive en rutas `/api/v2/...` que reflejan las actuales (por ejemplo, `/api/v2/webhooks/meta` y `/api/v2/account/...`). Lo que no cambia se sigue usando desde las rutas actuales.
- **Feature flag por cuenta.** Cada cuenta tiene un flag `aiV2`. Solo las cuentas con el flag usan v2, tanto en el backend como en el frontend. Lo activa Respondí, no el usuario.
- **El frontend también va detrás del flag.** Las pantallas nuevas y los cambios de v2 solo se ven en cuentas con el flag. Cuando una pantalla de v2 cambia mucho, se hace una **pantalla nueva** en lugar de llenar la actual de condiciones.
- **Al final, v2 reemplaza a v1.** Cuando todas las cuentas estén en v2, el flag pasa a ser el comportamiento por defecto y se retira el código de v1.

El detalle técnico de esta estrategia está en la [etapa 2](2_fundacion-v2.md).

### Restricción de Meta

Cada app de Meta tiene **una sola URL de webhook** para WhatsApp, Messenger e Instagram, y hoy es `/api/webhooks/meta`. Por eso los mensajes reales siguen llegando ahí, y ese webhook **pasa cada mensaje al flujo v1 o v2 según el flag de la cuenta**. El endpoint `/api/v2/webhooks/meta` existe para el simulador y para pruebas directas.

## Etapas

| Etapa | Qué resuelve | Depende de | Esfuerzo estimado | Estado |
|---|---|---|---|---|
| [1. Avisos](1_avisos.md) | El dueño ve qué chats necesitan su atención y los abre con un toque | — | 2 semanas | **Terminada** |
| [2. Fundación v2](2_fundacion-v2.md) | Flag por cuenta, endpoints `/v2`, flujo v2 con la habilidad Recepción igual a v1, evals y medición | 1 | 2–3 semanas | Pendiente |
| [3. Inventario y buscador](3_inventario-y-buscador.md) | Productos con variantes y stock, carga masiva y búsqueda real | 2 | 4–6 semanas | Pendiente |
| [4. Ventas](4_ventas.md) | Habilidad Ventas: carrito y pedidos; pantalla de pedidos para el dueño | 2 y 3 | 4–6 semanas | Pendiente |
| [5. Reservas](5_reservas.md) | Habilidad Reservas: disponibilidad, citas y cambios; pantalla de agenda | 2 | 4–6 semanas | Pendiente |
| [6. Postventa](6_postventa.md) | Habilidad Postventa: estado del pedido, cambios y devoluciones | 4 | 3–4 semanas | Pendiente |

Las estimaciones son gruesas, para una persona, y se ajustan al detallar cada etapa.

**Orden por decidir:** Reservas (5) solo depende de la Fundación (2), así que puede ir **antes** que Inventario y Ventas (3 y 4). Los clientes actuales son gimnasios y negocios de servicios, así que Reservas puede dar valor antes.

```
1. Avisos ✓
     │
2. Fundación v2
     ├──► 3. Inventario ──► 4. Ventas ──► 6. Postventa
     └──► 5. Reservas
```

## Principios que se mantienen en todas las etapas

- **No guardamos el historial de mensajes.** La memoria de cada conversación dura una hora, y esa promesa no cambia. Lo que se guarda más tiempo (avisos, carritos, pedidos, citas) son datos estructurados, nunca el texto de los chats. Ver [ADR 0003](../ai-engineering-v2/adr/0003-no-conversation-storage.md).
- **Respondí no cobra en nombre del negocio.** El dueño envía su propio link de pago o su cuenta para transferencias. Ver [ADR 0004](../ai-engineering-v2/adr/0004-respondi-does-not-charge.md).
- **Nada se crea sin confirmación.** El cliente confirma antes de crear un pedido o una cita, y el dueño confirma cada pedido antes de cobrar. Ver [ADR 0005](../ai-engineering-v2/adr/0005-confirmation-before-actions.md).
- **Una sola fuente de verdad.** Cada dato vive en un solo lugar; las FAQs solo para lo que no cabe en otra sección.
- **El dueño tiene el control.** El bot nunca promete algo que el negocio no cargó, y el dueño decide el tono y la intensidad de la venta.
- **v1 no se rompe.** Todo cambio en código compartido mantiene las pruebas de v1 en verde.

## Cada etapa incluye

Para que cada etapa quede completa, todas tienen las mismas partes:

- **Backend:** endpoints `/v2`, datos nuevos y lógica, detrás del flag.
- **AI:** instrucciones de la habilidad, herramientas y estado (según [`../ai-engineering-v2/`](../ai-engineering-v2/index.md)).
- **Frontend:** pantallas nuevas o cambios, detrás del flag.
- **Evals:** casos de prueba de la habilidad, que deben pasar antes de activar el flag a un cliente.
- **Medición:** eventos en PostHog sin datos personales.
- **Legal:** cambios en la política de privacidad y los términos, cuando la etapa guarda datos nuevos.

## Pantallas del frontend (vista general)

| Pantalla | Etapa | Tipo | Flag |
|---|---|---|---|
| Avisos | 1 | Existe | No (todas las cuentas) |
| Simulador v2 (llama a `/api/v2/webhooks/meta`) | 2 | Cambio a la existente | `aiV2` |
| Habilidades (qué hace el asistente, intensidad de venta) | 2 | **Nueva** | `aiV2` |
| Inventario (productos con variantes y stock, carga masiva) | 3 | **Nueva** (reemplaza "Productos y servicios" para cuentas v2) | `aiV2` |
| Pedidos | 4 | **Nueva** | `aiV2` |
| Agenda (disponibilidad y citas) | 5 | **Nueva** | `aiV2` |
| Solicitudes de cambio o devolución | 6 | Pestaña dentro de Pedidos | `aiV2` |
| Inicio: tarjetas de pedidos y citas | 4, 5 | Cambio a la existente | `aiV2` |
| Avisos: tipos nuevos (pedido, reserva, cambio) | 4, 5, 6 | Cambio a la existente | `aiV2` |

## Temas transversales

- **Privacidad y términos:** se actualizan en las etapas 4, 5 y 6, antes de guardar datos de pedidos y citas.
- **Planes y precios:** qué habilidad entra en qué plan, y nuevos límites (productos, pedidos, citas). Medir el costo por mensaje en evals antes de fijar precios. Ver [`../ai-engineering-v2/06-models-cost-latency.md`](../ai-engineering-v2/06-models-cost-latency.md).
- **Evals:** la batería actual de regresión se vuelve el set base de v2 y cada etapa suma los suyos. Ver [`../ai-engineering-v2/04-evals.md`](../ai-engineering-v2/04-evals.md).
- **Medición:** ver [`../ai-engineering-v2/07-observability.md`](../ai-engineering-v2/07-observability.md).

## Despliegue gradual de v2

1. **Cuentas demo** (gimnasio, tienda y clínica de prueba).
2. **Cuenta de Respondí.**
3. **Clientes piloto** que acepten probarlo.
4. **Todas las cuentas.**
5. **Retiro de v1:** v2 pasa a ser el comportamiento por defecto, se elimina el flag y se borra el código de v1.

Cada paso se da solo si los evals pasan y las métricas de producción no empeoran.
