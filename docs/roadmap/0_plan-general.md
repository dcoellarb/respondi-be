# Plan general: de respuestas automáticas a ventas

Hoy Respondí contesta preguntas con la información que carga cada negocio. Este plan lo lleva, en cinco etapas, a avisar al dueño, conocer el inventario, crear pedidos y atender la postventa. Cada etapa sirve por sí sola y prepara la siguiente.

| Etapa | Qué resuelve | Depende de | Esfuerzo estimado |
|---|---|---|---|
| 1. Avisos | El dueño ve en su panel qué chats necesitan su atención y los abre con un toque | — | 2 semanas |
| 2. Inventario y buscador | Productos con variantes (talla, color, modelo…), stock y búsqueda real | — | 4–6 semanas |
| 3 + 4. Agente de ventas y pantalla de ventas | El bot crea pedidos y el dueño cobra y despacha desde el panel | 1 y 2 | 6–8 semanas |
| 5. Postventa de productos | Estado del pedido, cambios y devoluciones | 3 + 4 | 3–4 semanas |

Las estimaciones son gruesas, para una persona, y se ajustan al detallar cada etapa.

## Principios que se mantienen en todas las etapas

- **No guardamos el historial de mensajes.** La memoria de cada conversación dura una hora después del último mensaje, y esa promesa no cambia. Lo que se guarde más tiempo (avisos, pedidos) son datos puntuales, nunca el texto de los chats.
- **Respondí no cobra en nombre del negocio.** El dueño envía su propio link de pago o su cuenta para transferencias. Así evitamos recibir dinero de terceros y no dependemos de webhooks de pago.
- **Una sola fuente de verdad.** Cada dato vive en un solo lugar: planes, productos, horarios y direcciones en sus secciones; las FAQs solo para lo que no cabe en ellas.
- **El dueño tiene el control.** El bot nunca promete algo que el negocio no cargó, y el dueño decide el tono y la intensidad de la venta.

## Etapa 1: Avisos

Detalle en [`1_avisos.md`](1_avisos.md).

Una pantalla "Mensajes", con badge en el menú, con los chats que necesitan atención: el bot no supo responder, el cliente pidió hablar con una persona o quiere comprar. Cada aviso abre el chat directamente (WhatsApp con `wa.me`). No enviamos correos ni mensajes al dueño: él entra al panel y lo actualiza cuando lo necesita.

## Etapa 2: Inventario y buscador

**Objetivo:** que el bot sepa todo lo que el negocio tiene para ofrecer y encuentre lo que el cliente busca.

- **Variantes genéricas:** el negocio define los atributos de cada producto (talla y color en ropa; modelo o capacidad en otros) y el stock de cada combinación.
- **Más productos por plan:** el límite actual (50 en Gold) no alcanza para una tienda. Revisar límites y precios de los planes.
- **Carga masiva desde Excel o CSV:** nadie carga 300 prendas a mano.
- **Buscador:** con cientos de productos ya no se puede pasar el catálogo completo al modelo en cada mensaje. Primero se busca ("vestido negro talla M, menos de 40 USD": filtros por atributo, precio y stock, más búsqueda por texto o significado) y el modelo recibe solo los resultados.
- **Fotos en el chat:** enviar la imagen del producto por WhatsApp, Instagram y Messenger.

**Decisiones abiertas:** cómo se mantiene el stock al día (a mano, CSV, o integración con Shopify, WooCommerce o el catálogo de Meta más adelante) y qué motor de búsqueda usar.

## Etapas 3 y 4: Agente de ventas y pantalla de ventas

Van juntas: un agente que cierra ventas necesita dónde dejarlas, y la pantalla de ventas necesita pedidos que mostrar.

**Agente de ventas (3):**
- Un solo agente con **estilos configurables** en lugar de dos sistemas:
  - *Servicios:* cierre inverso, llevar al cliente a decidir (reservar, inscribirse).
  - *Productos:* asesor que conoce todo el catálogo y propone lo que encaja con lo que busca el cliente.
  Un negocio que vende ambas cosas (un gimnasio con suplementos) usa los dos.
- El dueño elige la intensidad. Un cierre demasiado agresivo por WhatsApp daña la marca.
- Pasa de responder a **actuar**: buscar stock, armar el pedido y pedir los datos de entrega. Probablemente necesite un modelo más capaz y cueste más por mensaje.
- Al cerrar, **crea el pedido** y genera un aviso de la etapa 1.

**Pantalla de ventas (4):**
- Lista de pedidos con su estado: nuevo, pago enviado, pagado, despachado, entregado, cancelado.
- El dueño envía el link de pago o los datos de transferencia con un toque, marca el pago y el despacho.
- **Comprobantes de transferencia:** el cliente suele mandar una foto. Hoy el bot no procesa imágenes; hay que agregarlo.

**Medición:** conversaciones que terminaron en pedido y pedidos pagados. Ese número es el que vende Respondí a otros negocios.

**Implicaciones:**
- Se guardan datos de los clientes finales (nombre, dirección, teléfono). Hay que actualizar la política de privacidad y cumplir la LOPDP. Los mensajes siguen sin guardarse.
- Términos: el bot puede equivocarse en un precio o en el stock, y el negocio confirma cada pedido antes de cobrar.
- Probablemente un plan superior, porque el agente de ventas consume más.

## Etapa 5: Postventa de productos

- "¿Dónde está mi pedido?", cambios de talla y devoluciones, con los pedidos de la etapa 4.
- Avisar al cliente que su pedido salió, cuando pasaron más de 24 horas desde su último mensaje, requiere **plantillas de Meta aprobadas y pagadas por mensaje**. El costo se refleja en los planes.

**Para servicios**, el equivalente con más valor es **agendar, reagendar y recordar citas**. Puede ser una etapa futura propia.

## Temas transversales

- **Privacidad y términos:** revisar en las etapas 1 (identificador del cliente en el aviso), 3 + 4 (datos de pedido) y 5 (mensajes proactivos).
- **Planes y precios:** qué etapa entra en qué plan, y límites nuevos (productos, pedidos, plantillas).
- **Costo por mensaje:** el agente de ventas y las plantillas de Meta suben el costo. Medirlo antes de fijar precios.
- **Analítica en PostHog:** eventos de cada etapa sin datos personales, como hasta ahora.
- **Pruebas:** mantener la batería de conversaciones reales contra producción, y sumar casos de cada etapa.
