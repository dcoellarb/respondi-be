# Etapa 5: Reservas

Parte del [plan general](0_plan-general.md). Depende solo de la [Fundación v2](2_fundacion-v2.md): puede hacerse antes que Inventario y Ventas. Diseño de la habilidad en [`skills/booking.md`](../ai-engineering-v2/skills/booking.md).

## Objetivo

Que el asistente agende citas y clases ofreciendo solo horarios realmente libres, y que maneje cambios y cancelaciones. El dueño ve su agenda en el panel.

## Alcance

### 1. Modelo de disponibilidad

Hoy Respondí solo conoce el horario de atención. Para agendar hace falta saber, por servicio:

- **Duración** de la cita o clase.
- **Capacidad:** una persona (consulta) o varias (clase de grupo).
- **Quién atiende:** sin personal asignado, o por persona (cada una con su horario).
- **Dónde:** qué dirección o sucursal.
- **Bloqueos:** feriados, vacaciones, horarios tomados fuera de Respondí.
- **Margen** entre citas y anticipación mínima para reservar.
- **Política de cancelación:** hasta cuándo se puede cancelar o cambiar.

### 2. Habilidad Reservas

- **Instrucciones** de [`skills/booking.md`](../ai-engineering-v2/skills/booking.md).
- **Herramientas:** `find_free_slots`, `hold_slot`, `create_appointment`, `get_my_appointments`, `reschedule_appointment`, `cancel_appointment` ([`03-tool-contracts.md`](../ai-engineering-v2/03-tool-contracts.md)).
- **Router:** aprende a elegir Reservas y a mantener al cliente en ella mientras tenga una reserva en curso.

### 3. Estado: reserva en curso y cita

- Reserva en curso: armando → retenida → confirmada o vencida.
- Cita: reservada → asistió, no asistió, reprogramada o cancelada.
- La retención dura pocos minutos, para que nadie más tome el horario mientras el cliente confirma.
- Detalle en [`02-state-model.md`](../ai-engineering-v2/02-state-model.md).

### 4. Confirmación

Proponer → el cliente confirma → se crea la cita. Igual para cambios y cancelaciones ([ADR 0005](../ai-engineering-v2/adr/0005-confirmation-before-actions.md)).

## Endpoints

| Ruta | Para qué |
|---|---|
| `GET/PUT /api/v2/account/availability` | Reglas de disponibilidad por servicio y personal |
| `GET/POST/DELETE /api/v2/account/availability/blocks` | Bloqueos (feriados, vacaciones, horarios tomados) |
| `GET /api/v2/account/appointments` | Agenda por rango de fechas |
| `POST /api/v2/account/appointments` | El dueño agenda a mano (por ejemplo, alguien que llamó) |
| `POST /api/v2/account/appointments/{appointmentId}/status` | Marcar asistió, no asistió o cancelada |
| `GET/PUT /api/v2/account/skills/booking` | Activar Reservas y su configuración |

## Frontend

- **Pantalla nueva "Agenda"** (`/cuenta/agenda`), solo con el flag:
  - Vista por día y semana con las citas, en celular primero.
  - Detalle de una cita: servicio, cliente, estado, y acciones (cancelar, marcar asistió o no asistió, abrir el chat).
  - Crear una cita a mano y bloquear horarios.
- **Configuración de disponibilidad:** en la misma pantalla Agenda o en una pantalla aparte. Es distinta a "Direcciones y horarios": esa sigue siendo el horario de atención que el asistente informa, y esta define cómo se reserva.
- **Habilidades:** activar Reservas, la política de cancelación y la anticipación mínima.
- **Avisos:** tipos nuevos "Nueva reserva", "Reserva cambiada" y "Reserva cancelada". Es un cambio chico: condición dentro de la pantalla existente.
- **Inicio:** tarjeta "Agenda" con las citas de hoy y de mañana, y botón a la pantalla.

## Legal

- **Privacidad:** qué datos del cliente se guardan en una cita (nombre, teléfono), para qué y por cuánto tiempo.
- **Términos:** el negocio es responsable de cumplir las citas agendadas y de mantener su disponibilidad al día.

## Evals

Los escenarios de [`skills/booking.md`](../ai-engineering-v2/skills/booking.md):

- Clase de prueba el sábado.
- Día cerrado.
- Dos clientes por el último cupo.
- Retención vencida.
- Reprogramar.
- Cancelación tardía.
- Precio en medio de una reserva.
- "Ok" ambiguo.

Métricas de tolerancia cero: horarios inventados y citas sin confirmación.

## Medición

- Eventos `appointment_created` y `appointment_status_changed`.
- Embudo propuesta de horarios → cita → asistió.
- Tasa de no asistencia, por negocio.

## Más adelante

- **Recordatorios** antes de la cita: pasadas 24 horas sin mensajes del cliente requieren plantillas de Meta, pagadas por mensaje.
- **Sincronización con Google Calendar.**

## Plan de trabajo

| # | Tarea | Esfuerzo |
|---|---|---|
| 1 | Modelo de disponibilidad y cálculo de horarios libres | 5–7 días |
| 2 | Estado: reserva en curso, retención y cita | 3–4 días |
| 3 | Herramientas de Reservas con sus contratos y pruebas | 3–4 días |
| 4 | Instrucciones de la habilidad y router | 2–3 días |
| 5 | Endpoints de disponibilidad, agenda y configuración | 3–4 días |
| 6 | Pantalla Agenda, configuración, Habilidades, Avisos e Inicio | 6–8 días |
| 7 | Clínica demo y evals de reservas | 2–3 días |
| 8 | Privacidad y términos | 1 día |

## Criterios de salida

- La clínica demo y el gimnasio demo agendan correctamente en todos los escenarios de evals.
- Cero horarios inventados y cero citas sin confirmación.
- El dueño ve y gestiona su agenda desde el panel.
