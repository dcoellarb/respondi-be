# Etapa 3: Inventario y buscador

Parte del [plan general](0_plan-general.md). Depende de la [Fundación v2](2_fundacion-v2.md).

## Objetivo

Que el asistente sepa todo lo que el negocio tiene para ofrecer y encuentre lo que el cliente busca, aunque sean cientos de productos con tallas, colores o modelos. Es la base de la habilidad Ventas.

## Alcance

### 1. Productos con variantes y stock

- **Atributos definidos por el negocio:** talla y color en ropa; modelo, capacidad o sabor en otros rubros. Cada producto elige sus atributos.
- **Variantes:** cada combinación (por ejemplo, "M / negro") con su stock y, opcionalmente, su propio precio.
- **Productos sin variantes** siguen funcionando como hoy.
- **Compatibilidad con v1:** las variantes se guardan como datos adicionales del producto o como items aparte, de forma que v1 siga leyendo los productos sin cambios. La forma exacta se decide al diseñar las claves.

### 2. Más productos por plan

El límite actual (50 en Gold) no alcanza para una tienda. Revisar límites y precios de los planes junto con el costo medido en evals.

### 3. Carga masiva

- Importar y exportar productos y variantes desde Excel o CSV.
- Vista previa antes de importar, con errores por fila.
- Pensado para actualizar el stock con frecuencia.

### 4. Buscador

Con cientos de productos ya no se puede pasar el catálogo completo al modelo en cada mensaje. Primero se busca y el modelo recibe solo los resultados.

- **Filtros:** categoría, atributos, rango de precio, solo con stock.
- **Texto:** nombre y descripción, tolerante a errores de escritura.
- **Por significado** (búsqueda semántica), si los evals muestran que hace falta ("algo para una boda en la playa").
- **Motor por decidir:** filtros sobre DynamoDB, un servicio de búsqueda, o búsqueda semántica. Se decide con evals sobre la tienda demo.
- Es la herramienta `search_catalog` de [`03-tool-contracts.md`](../ai-engineering-v2/03-tool-contracts.md).

### 5. Fotos en el chat

Enviar la imagen del producto por WhatsApp, Messenger e Instagram cuando el cliente la pida o al proponer un producto.

### 6. Recepción usa el buscador

En cuentas v2 con catálogos grandes, Recepción deja de cargar "hasta 50 productos" y usa la búsqueda.

## Endpoints

| Ruta | Para qué |
|---|---|
| `GET/POST /api/v2/account/inventory` | Listar y crear productos con variantes |
| `GET/PUT/PATCH/DELETE /api/v2/account/inventory/{productId}` | Ver y editar un producto con sus variantes |
| `PATCH /api/v2/account/inventory/{productId}/variants/{variantId}` | Actualizar stock o precio de una variante |
| `POST /api/v2/account/inventory/import` | Carga masiva (vista previa y confirmación) |
| `GET /api/v2/account/inventory/export` | Exportar a CSV |

## Frontend

- **Pantalla nueva "Inventario"** (`/cuenta/inventario`), solo con el flag. Reemplaza "Productos y servicios" en el menú para cuentas v2, porque el modelo de datos cambia (atributos, variantes, stock). La pantalla actual queda igual para v1.
  - Lista con búsqueda y filtros, stock total por producto y alerta de poco stock.
  - Edición de un producto: atributos, tabla de variantes con stock y precio, fotos.
  - Carga masiva: subir archivo, vista previa con errores, confirmar.
- **Servicios:** se siguen editando como hoy. Si la pantalla nueva los incluye, que sea en una pestaña separada.
- **Inicio:** el resumen de configuración muestra "Inventario" en lugar de "Productos y servicios" para cuentas v2.

## Evals

- Búsquedas por atributo ("vestido negro talla M"), por precio ("menos de 40 dólares") y por texto con errores de escritura.
- Nunca ofrecer una variante sin stock.
- Catálogo de la tienda demo con al menos 200 productos.

## Medición

- Búsquedas por mensaje, resultados vacíos y tiempo de búsqueda.
- Uso de la carga masiva (filas importadas, errores), sin datos de los productos.

## Plan de trabajo

| # | Tarea | Esfuerzo |
|---|---|---|
| 1 | Modelo de datos de atributos y variantes, compatible con v1 | 3–4 días |
| 2 | Endpoints `/api/v2/account/inventory` | 4–5 días |
| 3 | Carga masiva (importar y exportar) | 4–5 días |
| 4 | Buscador: elegir el motor con evals e implementarlo | 5–8 días |
| 5 | Fotos en el chat | 2–3 días |
| 6 | Pantalla Inventario | 5–7 días |
| 7 | Tienda demo y evals de búsqueda | 2–3 días |

## Criterios de salida

- La tienda demo con 200 o más productos responde bien a búsquedas por atributo, precio y texto.
- Ninguna respuesta ofrece algo sin stock.
- El dueño puede cargar y actualizar su inventario desde un archivo.
