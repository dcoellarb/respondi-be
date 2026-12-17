# Asapp Electronic — API de Integración Externa

> Referencia completa para sistemas externos (ERPs, puntos de venta, sistemas de remesas, sistemas
> contables) que emiten y consultan comprobantes electrónicos SRI Ecuador a través de Asapp.
>
> Este documento reemplaza las dos guías anteriores (`asapp-api-externa.md` v1 y `asapp-api-v2.md`
> v2) — unifica ambas formas de **crear** un comprobante bajo un solo documento, junto con todos los
> endpoints de **consulta** (estado, RIDE, XML, reconsulta SRI), que son compartidos y funcionan
> igual sin importar cuál versión de creación se use.
>
> Última actualización: 2026-10-16

---

## 1. Entornos

| Entorno | Base URL (host) |
|---------|------------------|
| Dev / QA | `https://electronic-api-dev.asapp.com.ec` |
| Producción | `https://electronic-api.asapp.com.ec` |

Todas las rutas de este documento se muestran completas, con el prefijo `/api/...` incluido —
concatenar directamente con la base URL del entorno que corresponda.

**Regla crítica:** el campo `ambiente` dentro del JSON del request controla a qué SRI va el
comprobante (pruebas o producción) — es **independiente de la base URL** usada. Un comprobante con
`ambiente` de pruebas enviado a la URL de producción va al SRI de pruebas igual, y no tiene validez
tributaria aunque la URL diga "producción".

**API keys:** son independientes por empresa y por entorno. La key generada en el portal de dev no
sirve en prod y viceversa.

---

## 2. Autenticación

```
X-Api-Key: asapp_<clave>
```

Se generan en el portal Asapp: **Configuración → Empresa → Integración API → Generar key**. Se
muestran una única vez — si se pierde, hay que revocar y generar una nueva (no es recuperable, solo
se guarda el hash). Respuesta si la key es inválida, ausente o revocada: `401 Unauthorized`.

---

## 3. Elegir entre v1 y v2 — decisión del proyecto integrador

Asapp expone **dos formatos de request para crear un comprobante**. Ambos llegan al mismo motor
interno (generación de XML, ClaveAcceso, firma XAdES, envío SRI) — la diferencia es solo la forma
del JSON de entrada. El resto de la API (consulta de estado, RIDE, XML, batch, reconsulta) es
**idéntico para ambas**.

| | v1 — códigos SRI | v2 — business-friendly |
|---|---|---|
| Endpoint | `POST /api/v1/api/comprobantes` | `POST /api/v2/api/comprobantes` |
| Formato de campos | Códigos SRI crudos: `tipoDocumento: "01"`, `codigoPorcentaje: "4"`, `formaPago: "01"` | Valores de negocio: `tipo: "factura"`, `iva: "15"`, `metodo: "efectivo"` |
| Conocimiento SRI requerido | Sí — el integrador debe conocer la Tabla de tipos de documento, IVA y formas de pago del SRI | No — Asapp traduce internamente |
| Cuándo usarla | Integraciones que ya tienen estos códigos mapeados en su propio sistema (ej. migran desde otro proveedor de facturación electrónica que ya usa códigos SRI) | **Recomendada para integraciones nuevas** — menos superficie de error, el integrador no necesita seguir cambios del catálogo SRI |
| Límite conocido | Sin límite de catálogo — pasa el código directo sin validar contra catálogo | Ninguno — alias de negocio cubren los 8 métodos de pago vigentes (ver §13) |

**La elección es decisión de cada proyecto integrador** — ambas producen el mismo XML y el mismo
flujo SRI. No hay ninguna ventaja de rendimiento o confiabilidad de una sobre la otra.

También existe un tercer modo, para sistemas legacy que ya generan su propio XML SRI — ver §7
(`POST /api/v1/api/xml`).

---

## 4. Flujo de emisión (asíncrono, igual para v1 y v2)

La API nunca bloquea esperando al SRI:

```
1. POST .../comprobantes  (v1 o v2)
   → 202 Accepted + { comprobanteId, claveAcceso, numeroComprobante, estado: "Generado" }

2. Asapp procesa en background:
   Genera XML (SRI v1.1.0) → Firma (XAdES-SHA1) → Envía al SRI → Polling autorización
   → Si AUTORIZADO: genera RIDE PDF + envía email al cliente

3. GET .../estado  (§8) — polling hasta estadoGeneral == "Finalizado" o "RequiereAccion"
```

Tiempo típico hasta autorizado: **5–30 segundos**. El SRI puede demorar más en horas pico. El campo
`estado` de la respuesta inicial (paso 1) solo refleja el momento de creación — **no es el estado
final**, para eso está el endpoint de consulta (§8).

---

## 5. Creación — v1 (códigos SRI crudos)

```
POST /api/v1/api/comprobantes
X-Api-Key: asapp_...
Content-Type: application/json
```

El campo `tipoDocumento` es el discriminador — un único endpoint maneja los 6 tipos de comprobante.

### Campos comunes a todos los tipos

| Campo | Tipo | Req. | Descripción |
|-------|------|------|-------------|
| `tipoDocumento` | string | ✅ | `"01"` FAC · `"03"` LC · `"04"` NC · `"05"` ND · `"06"` GR · `"07"` Retención |
| `ambiente` | string | ✅ | `"Pruebas"` o `"Produccion"` |
| `establecimiento` | string(3) | ✅ | Código SRI: `"001"`, `"002"`... Debe existir configurado en Asapp |
| `puntoEmision` | string(3) | ✅ | Código SRI: `"001"`, `"002"`... |
| `secuencial` | long? | — | `null` = Asapp asigna atómicamente · número = sistema externo gestiona |
| `claveAcceso` | string(49)? | — | Clave de acceso generada por el sistema externo. Si viene, `secuencial` es obligatorio y la clave debe coincidir con fecha, tipo, RUC de la empresa, ambiente, establecimiento, punto de emisión y secuencial (solo el código numérico es libre). Si se omite, Asapp la genera. La respuesta no cambia |
| `fechaEmision` | datetime | ✅ | ISO 8601 con zona Ecuador: `2026-07-08T10:30:00-05:00` |
| `infoAdicional` | array | — | `[{ "nombre": "...", "valor": "..." }]` — visible en RIDE |

### Receptor — FAC (01), LC (03), NC (04), ND (05)

| Campo | Tipo | Req. | Descripción |
|-------|------|------|-------------|
| `tipoIdentificacionReceptor` | string(2) | ✅ | Ver §15 |
| `identificacionCliente` | string(20) | ✅ | RUC, cédula, pasaporte, etc. |
| `razonSocialCliente` | string(300) | ✅ | Nombre o razón social del cliente |
| `direccionComprador` | string(300) | — | Dirección del comprador |
| `emailCliente` | string | — | Email(s) para enviar el RIDE cuando sea autorizado. Múltiples separados por `,` `;` o `\|`. Si se omite, no se envía email. |

### Productos y pagos — FAC (01), LC (03)

| Campo | Tipo | Req. | Descripción |
|-------|------|------|-------------|
| `detalles` | array | ✅ | Líneas del comprobante — ver estructura abajo |
| `pagos` | array | ✅ | Formas de pago — ver §13 |
| `propina` | decimal | — | Default `0` |
| `moneda` | string | — | Default `"DOLAR"` |
| `guiaRemision` | string | — | Número de GR vinculado |

**Estructura de cada detalle:**
```json
{
  "codigoPrincipal": "PROD-001",
  "descripcion": "Descripción del producto o servicio",
  "cantidad": 1,
  "precioUnitario": 100.00,
  "descuento": 0,
  "impuestos": [
    { "codigo": "2", "codigoPorcentaje": "4", "tarifa": 15, "baseImponible": 100.00, "valor": 15.00 }
  ]
}
```

### FAC (01) — campos adicionales

| Campo | Tipo | Req. | Descripción |
|-------|------|------|-------------|
| `placa` | string(20) | ⚠️ | Placa del vehículo. **Obligatoria solo si la empresa está registrada en Asapp como operadora de transporte terrestre** y no tiene una excepción puntual activada. Si falta y aplica, la API rechaza con `422` y `errorCode: "PlacaRequerida"` antes de generar el XML. Para empresas que no son operadoras de transporte, este campo se ignora si se envía. |

### NC (04) — campos adicionales

| Campo | Tipo | Req. | Descripción |
|-------|------|------|-------------|
| `codDocModificado` | string(2) | ✅ | Código del comprobante que modifica (`"01"` FAC) |
| `numDocModificado` | string(17) | ✅ | ClaveAcceso (49 dígitos) del comprobante original |
| `fechaEmisionDocSustento` | datetime | ✅ | Fecha del comprobante original |
| `motivo` | string(300) | ✅ | Razón de la nota de crédito |
| `razonDevolucion` | string | — | Código de razón (ej: `"01"`) |

### ND (05) — campos adicionales

| Campo | Tipo | Req. | Descripción |
|-------|------|------|-------------|
| `codDocModificado` | string(2) | ✅ | Código del comprobante que modifica |
| `numDocModificado` | string(17) | ✅ | ClaveAcceso del comprobante original |
| `fechaEmisionDocSustento` | datetime | ✅ | Fecha del comprobante original |
| `detalles` | array | ✅ | En ND, los detalles representan los **motivos** del débito |
| `pagos` | array | ✅ | Condiciones de pago |

### GR (06) — campos del destinatario y transporte

| Campo | Tipo | Req. | Descripción |
|-------|------|------|-------------|
| `tipoIdentificacionDestinatario` | string(2) | ✅ | |
| `identificacionDestinatario` | string(20) | ✅ | |
| `razonSocialDestinatario` | string(300) | ✅ | |
| `dirDestinatario` | string(300) | ✅ | Dirección de entrega |
| `emailDestinatario` | string | — | Mismo comportamiento que `emailCliente` |
| `dirPartida` | string(300) | ✅ | Dirección de origen |
| `motivoTraslado` | string(300) | ✅ | |
| `fechaIniTransporte` | datetime | ✅ | |
| `fechaFinTransporte` | datetime | ✅ | |
| `rucTransportista` | string(13) | ✅ | RUC de la empresa transportista |
| `razonSocialTransportista` | string(300) | ✅ | |
| `placa` | string(20) | ✅ | Placa del vehículo |
| `codDocSustentoGr` | string(2) | ✅ | Tipo del doc. de sustento (`"01"` = factura) |
| `numDocSustentoGr` | string(17) | ✅ | Número del doc. de sustento (`"001-001-000000184"`) |
| `numAutDocSustentoGr` | string(49) | ✅ | ClaveAcceso del doc. de sustento |
| `fechaEmisionDocSustentoGr` | datetime | ✅ | |

### Retención (07) — campos

| Campo | Tipo | Req. | Descripción |
|-------|------|------|-------------|
| `periodoFiscalMes` | int | ✅ | Mes: 1–12 |
| `periodoFiscalAnio` | int | ✅ | Año: ej. `2026` |
| `tipoIdSujetoRetenido` | string(2) | ✅ | |
| `idSujetoRetenido` | string(20) | ✅ | |
| `razonSocialSujetoRetenido` | string(300) | ✅ | |
| `emailSujetoRetenido` | string | — | Mismo comportamiento que `emailCliente` |
| `docsSustento` | array | ✅ | Ver estructura abajo |

**Estructura de cada `DocSustento`:**
```json
{
  "codSustento": "01",
  "codDocSustento": "01",
  "numDocSustento": "001-001-000000200",
  "fechaEmisionDocSustento": "2026-07-07T00:00:00-05:00",
  "numAutDocSustento": "0707202618021792456789001001001000000200123456781",
  "formaPago": "01",
  "pagoLocExt": "01",
  "retenciones": [
    { "codigo": "1", "codigoRetencion": "303", "baseImponible": 1000.00, "porcentajeRetener": 2 }
  ]
}
```

### Respuestas

**Éxito (202 Accepted):**
```json
{
  "comprobanteId": 1847,
  "claveAcceso": "0805202601179240190100110010010000001841234567818",
  "numeroComprobante": "001-001-000000184",
  "estado": "Generado",
  "error": null,
  "errorCode": null
}
```

**Error:**
```json
{
  "comprobanteId": null,
  "estado": "Error",
  "error": "Establecimiento '002' no encontrado.",
  "errorCode": "EstablecimientoNotFound",
  "claveAcceso": null,
  "numeroComprobante": null
}
```

`error` es texto libre para mostrar al usuario final — puede cambiar de redacción sin aviso.
**Para lógica de negocio, comparar siempre contra `errorCode`** (estable) — nunca contra el texto
de `error`.

### Ejemplos completos v1

<details>
<summary>Factura (01)</summary>

```json
{
  "tipoDocumento": "01",
  "ambiente": "Produccion",
  "establecimiento": "001",
  "puntoEmision": "001",
  "secuencial": null,
  "fechaEmision": "2026-07-08T10:30:00-05:00",
  "tipoIdentificacionReceptor": "04",
  "identificacionCliente": "1792456789001",
  "razonSocialCliente": "Empresa ABC S.A.",
  "direccionComprador": "Av. República del Salvador N34-183, Quito",
  "emailCliente": "facturacion@empresaabc.com",
  "propina": 0,
  "moneda": "DOLAR",
  "detalles": [
    {
      "codigoPrincipal": "SRV-001",
      "descripcion": "Servicio de desarrollo de software",
      "cantidad": 1,
      "precioUnitario": 1000.00,
      "descuento": 0,
      "impuestos": [
        { "codigo": "2", "codigoPorcentaje": "4", "tarifa": 15, "baseImponible": 1000.00, "valor": 150.00 }
      ]
    }
  ],
  "pagos": [{ "formaPago": "01", "total": 1150.00 }],
  "infoAdicional": [{ "nombre": "Orden de compra", "valor": "OC-2026-0099" }]
}
```
</details>

<details>
<summary>Liquidación de Compra (03)</summary>

```json
{
  "tipoDocumento": "03",
  "ambiente": "Produccion",
  "establecimiento": "001",
  "puntoEmision": "001",
  "secuencial": null,
  "fechaEmision": "2026-07-08T09:00:00-05:00",
  "tipoIdentificacionReceptor": "05",
  "identificacionCliente": "0912345678",
  "razonSocialCliente": "María Elena Torres",
  "emailCliente": "maria.torres@gmail.com",
  "moneda": "DOLAR",
  "detalles": [
    {
      "codigoPrincipal": "AGRIC-001",
      "descripcion": "Maíz duro seco quintal",
      "cantidad": 50,
      "precioUnitario": 28.00,
      "descuento": 0,
      "impuestos": [
        { "codigo": "2", "codigoPorcentaje": "0", "tarifa": 0, "baseImponible": 1400.00, "valor": 0 }
      ]
    }
  ],
  "pagos": [{ "formaPago": "01", "total": 1400.00 }]
}
```
</details>

<details>
<summary>Nota de Crédito (04)</summary>

```json
{
  "tipoDocumento": "04",
  "ambiente": "Produccion",
  "establecimiento": "001",
  "puntoEmision": "001",
  "secuencial": null,
  "fechaEmision": "2026-07-08T11:00:00-05:00",
  "tipoIdentificacionReceptor": "04",
  "identificacionCliente": "1792456789001",
  "razonSocialCliente": "Empresa ABC S.A.",
  "emailCliente": "facturacion@empresaabc.com",
  "codDocModificado": "01",
  "numDocModificado": "0807202618021900110010010000001801234567811",
  "fechaEmisionDocSustento": "2026-07-05T00:00:00-05:00",
  "motivo": "Devolución parcial por error en cantidad facturada",
  "moneda": "DOLAR",
  "detalles": [
    {
      "codigoPrincipal": "SRV-001",
      "descripcion": "Devolución parcial servicio",
      "cantidad": 1,
      "precioUnitario": 200.00,
      "descuento": 0,
      "impuestos": [
        { "codigo": "2", "codigoPorcentaje": "4", "tarifa": 15, "baseImponible": 200.00, "valor": 30.00 }
      ]
    }
  ]
}
```
</details>

<details>
<summary>Nota de Débito (05)</summary>

```json
{
  "tipoDocumento": "05",
  "ambiente": "Produccion",
  "establecimiento": "001",
  "puntoEmision": "001",
  "secuencial": null,
  "fechaEmision": "2026-07-08T12:00:00-05:00",
  "tipoIdentificacionReceptor": "04",
  "identificacionCliente": "1792456789001",
  "razonSocialCliente": "Empresa ABC S.A.",
  "emailCliente": "facturacion@empresaabc.com",
  "codDocModificado": "01",
  "numDocModificado": "0801202618021900110010010000001651234567812",
  "fechaEmisionDocSustento": "2026-07-01T00:00:00-05:00",
  "moneda": "DOLAR",
  "detalles": [
    {
      "codigoPrincipal": "INT-001",
      "descripcion": "Interés por mora — 30 días",
      "cantidad": 1,
      "precioUnitario": 45.00,
      "descuento": 0,
      "impuestos": [
        { "codigo": "2", "codigoPorcentaje": "4", "tarifa": 15, "baseImponible": 45.00, "valor": 6.75 }
      ]
    }
  ],
  "pagos": [{ "formaPago": "16", "total": 51.75, "plazo": 15, "unidadTiempo": "dias" }]
}
```
</details>

<details>
<summary>Guía de Remisión (06)</summary>

```json
{
  "tipoDocumento": "06",
  "ambiente": "Produccion",
  "establecimiento": "001",
  "puntoEmision": "001",
  "secuencial": null,
  "fechaEmision": "2026-07-08T08:00:00-05:00",
  "tipoIdentificacionDestinatario": "04",
  "identificacionDestinatario": "1792456789001",
  "razonSocialDestinatario": "Empresa ABC S.A.",
  "dirDestinatario": "Parque Industrial, Bloque C Local 12, Quito",
  "emailDestinatario": "logistica@empresaabc.com",
  "dirPartida": "Bodega Central, Av. Eloy Alfaro N36-92, Quito",
  "motivoTraslado": "Traslado a cliente",
  "fechaIniTransporte": "2026-07-08T07:00:00-05:00",
  "fechaFinTransporte": "2026-07-08T18:00:00-05:00",
  "rucTransportista": "1791234567001",
  "razonSocialTransportista": "Transporte Rápido S.A.",
  "placa": "PBZ-1234",
  "codDocSustentoGr": "01",
  "numDocSustentoGr": "001-001-000000184",
  "numAutDocSustentoGr": "0807202618021900110010010000001841234567818",
  "fechaEmisionDocSustentoGr": "2026-07-08T00:00:00-05:00",
  "detalles": [
    {
      "codigoPrincipal": "PROD-001",
      "descripcion": "Servidor rack 2U",
      "cantidad": 2,
      "precioUnitario": 0,
      "descuento": 0,
      "impuestos": []
    }
  ]
}
```
</details>

<details>
<summary>Comprobante de Retención (07)</summary>

```json
{
  "tipoDocumento": "07",
  "ambiente": "Produccion",
  "establecimiento": "001",
  "puntoEmision": "001",
  "secuencial": null,
  "fechaEmision": "2026-07-08T16:00:00-05:00",
  "periodoFiscalMes": 7,
  "periodoFiscalAnio": 2026,
  "tipoIdSujetoRetenido": "04",
  "idSujetoRetenido": "1792456789001",
  "razonSocialSujetoRetenido": "Empresa ABC S.A.",
  "emailSujetoRetenido": "conta@empresaabc.com",
  "docsSustento": [
    {
      "codSustento": "01",
      "codDocSustento": "01",
      "numDocSustento": "001-001-000000200",
      "fechaEmisionDocSustento": "2026-07-07T00:00:00-05:00",
      "numAutDocSustento": "0707202618021792456789001001001000000200123456781",
      "formaPago": "01",
      "pagoLocExt": "01",
      "retenciones": [
        { "codigo": "1", "codigoRetencion": "303", "baseImponible": 1000.00, "porcentajeRetener": 2 },
        { "codigo": "2", "codigoRetencion": "725", "baseImponible": 1000.00, "porcentajeRetener": 10 }
      ]
    }
  ]
}
```
</details>

---

## 6. Creación — v2 (business-friendly)

```
POST /api/v2/api/comprobantes
X-Api-Key: asapp_...
Content-Type: application/json
```

Mismo endpoint único para los 6 tipos — el campo `tipo` determina qué documento se emite. Ningún
campo requiere conocer códigos SRI.

### Mapeos automáticos

**`tipo` — tipo de comprobante**

| Valor en v2 | Alias aceptados | Tipo SRI |
|-------------|-----------------|----------|
| `factura` | `fac`, `01` | 01 |
| `liquidacion_compra` | `lc`, `03` | 03 |
| `nota_credito` | `nc`, `04` | 04 |
| `nota_debito` | `nd`, `05` | 05 |
| `guia_remision` | `gr`, `06` | 06 |
| `retencion` | `ret`, `07` | 07 |

Comparación case-insensitive y trimmed.

**`items[].iva` — tarifa de IVA**

| Valor | Descripción | Tarifa |
|-------|-------------|--------|
| `15` | IVA 15% (tarifa vigente 2026) | 15% |
| `0` | IVA 0% | 0% |
| `5` | IVA 5% | 5% |
| `exento` | Exento de IVA | 0% |
| `no_objeto` | No objeto de IVA | 0% |

`valor = round((cantidad × precioUnitario − descuento) × tarifa / 100, 2)` — calculado
automáticamente por Asapp.

**`pagos[].metodo` — forma de pago (ver §13 para el catálogo completo de 8 códigos SRI)**

| Valor | Alias | Código SRI |
|-------|-------|------------|
| `efectivo` | `cash` | 01 |
| `tarjeta_debito` | `debito` | 16 |
| `dinero_electronico` | `movil` | 17 |
| `tarjeta_credito` | `credito` | 19 |
| `transferencia` | `otros` | 20 |

**`ambiente`**

| Valor | Alias | Efecto |
|-------|-------|--------|
| `produccion` | `production`, `producción` | SRI producción — fiscalmente válido |
| `pruebas` | `test`, `qa`, `dev` | SRI pruebas — nunca válido fiscalmente |

**Tipo de identificación del receptor (auto-detectado, no existe campo `tipoIdentificacion` en v2)**

| Regla | Tipo detectado |
|-------|----------------|
| Exactamente `"9999999999999"` | Consumidor Final (07) |
| 13 dígitos numéricos | RUC (04) |
| 10 dígitos numéricos | Cédula (05) |
| Cualquier otro formato | Pasaporte / exterior (06) |

### Campos del request

**Comunes (todos los tipos)**

| Campo | Tipo | Req. | Descripción |
|-------|------|------|-------------|
| `tipo` | string | ✅ | Ver tabla de mapeos |
| `ambiente` | string | ✅ | `pruebas` o `produccion` |
| `establecimiento` | string | ✅ | Ej: `"001"` |
| `puntoEmision` | string | ✅ | Ej: `"001"` |
| `fecha` | string ISO 8601 | ✅ | Timezone Ecuador `-05:00` |
| `secuencial` | number | ❌ | Si se omite, Asapp auto-genera |
| `claveAcceso` | string(49) | ❌ | Clave generada por tu sistema (requiere `secuencial`; debe coincidir con los datos del comprobante). Si se omite, Asapp la genera |
| `moneda` | string | ❌ | Default: `"DOLAR"` |
| `propina` | number | ❌ | Default: 0 |
| `guiaRemision` | string | ❌ | Formato: `"001-001-000000001"` |
| `placa` | string | ⚠️ | Obligatoria solo para `tipo: "factura"` si la empresa es operadora de transporte. Para GR usar `transporte.placa`. |
| `infoAdicional` | array | ❌ | `{ "nombre": "...", "valor": "..." }` |

**`cliente` (Factura, LC, NC, ND)**

| Campo | Tipo | Req. | Descripción |
|-------|------|------|-------------|
| `cliente.identificacion` | string | ✅ | Tipo detectado automáticamente |
| `cliente.nombre` | string | ✅ | Para consumidor final, Asapp fuerza `"CONSUMIDOR FINAL"` |
| `cliente.email` | string | ❌ | Múltiples separados por `\|` |
| `cliente.direccion` | string | ❌ | |

**`items[]` (Factura, LC, NC, ND)**

| Campo | Tipo | Req. | Descripción |
|-------|------|------|-------------|
| `items[].descripcion` | string | ✅ | |
| `items[].cantidad` | number | ✅ | Acepta decimales |
| `items[].precioUnitario` | number | ✅ | Sin IVA |
| `items[].iva` | string | ✅ | Ver tabla de mapeos |
| `items[].descuento` | number | ❌ | Dólares absolutos, no porcentaje. Default: 0 |
| `items[].codigo` | string | ❌ | Default: `"SN"` |

**`pagos[]` (Factura, LC, NC — la ND no lleva `pagos`, el SRI lo rechaza)**

| Campo | Tipo | Req. | Descripción |
|-------|------|------|-------------|
| `pagos[].metodo` | string | ✅ | Ver tabla de mapeos |
| `pagos[].total` | number | ✅ | Incluye IVA |
| `pagos[].plazo` | number | ❌ | Solo crédito |
| `pagos[].unidadTiempo` | string | ❌ | `"dias"` o `"meses"`, solo crédito |

**NC y ND — documento modificado**

| Campo | Tipo | Req. | Descripción |
|-------|------|------|-------------|
| `motivo` | string | ✅ | |
| `documentoModificado.tipo` | string | ✅ | Ej: `"factura"` |
| `documentoModificado.numero` | string | ✅ | `"001-001-000000100"` |
| `documentoModificado.fechaEmision` | string ISO 8601 | ✅ | |

**GR — destinatario**

| Campo | Tipo | Req. | Descripción |
|-------|------|------|-------------|
| `destinatario.identificacion` | string | ✅ | |
| `destinatario.nombre` | string | ✅ | |
| `destinatario.direccion` | string | ❌ | |
| `destinatario.email` | string | ❌ | |

**GR — transporte**

| Campo | Tipo | Req. | Descripción |
|-------|------|------|-------------|
| `transporte.dirPartida` | string | ✅ | |
| `transporte.motivoTraslado` | string | ✅ | |
| `transporte.fechaInicio` | string ISO 8601 | ✅ | |
| `transporte.fechaFin` | string ISO 8601 | ✅ | |
| `transporte.rucTransportista` | string | ✅ | |
| `transporte.nombreTransportista` | string | ✅ | |
| `transporte.placa` | string | ✅ | |
| `transporte.tipoDocSustento` | string | ✅ | Ej: `"factura"` |
| `transporte.numeroDocSustento` | string | ✅ | `"001-001-000000100"` |
| `transporte.numeroAutorizacionSustento` | string | ✅ | 49 dígitos |
| `transporte.fechaDocSustento` | string ISO 8601 | ✅ | |

**`retencion` (solo tipo `retencion` — no usa `cliente`, `items` ni `pagos`)**

| Campo | Tipo | Req. | Descripción |
|-------|------|------|-------------|
| `retencion.mes` | number | ✅ | 1–12 |
| `retencion.anio` | number | ✅ | |
| `retencion.identificacion` | string | ✅ | |
| `retencion.nombre` | string | ✅ | |
| `retencion.email` | string | ❌ | |
| `retencion.documentosSustento` | array | ✅ | Ver abajo |

Cada elemento de `retencion.documentosSustento`:

| Campo | Tipo | Req. | Descripción |
|-------|------|------|-------------|
| `tipoDocumento` | string | ✅ | Ej: `"factura"` |
| `numeroDocumento` | string | ✅ | `"001-001-000000200"` |
| `fechaEmision` | string ISO 8601 | ✅ | |
| `numeroAutorizacion` | string | ✅ | 49 dígitos |
| `formaPago` | string | ❌ | Default: `"efectivo"` |
| `retenciones` | array | ✅ | Ver abajo |

Cada elemento de `retenciones`:

| Campo | Tipo | Req. | Descripción |
|-------|------|------|-------------|
| `tipoImpuesto` | string | ✅ | `"renta"` o `"iva"` |
| `codigoRetencion` | string | ✅ | Ej: `"303"` (honorarios), `"725"` (IVA 10%) |
| `baseImponible` | number | ✅ | |
| `porcentaje` | number | ✅ | Ej: `2`, `10` |

### Respuesta exitosa (202 Accepted)

```json
{
  "index": null,
  "comprobanteId": 1287,
  "claveAcceso": "0907202601179245678900110010010000012871234567819",
  "numeroComprobante": "001-001-000001287",
  "estado": "Generado",
  "error": null,
  "errorCode": null
}
```

`index` solo se usa en batch (§9) — con un ítem único siempre es `null`.

### Ejemplos completos v2

<details>
<summary>Factura a empresa (RUC)</summary>

```json
{
  "tipo": "factura",
  "ambiente": "pruebas",
  "establecimiento": "001",
  "puntoEmision": "001",
  "fecha": "2026-07-09T10:00:00-05:00",
  "cliente": {
    "identificacion": "1792456789001",
    "nombre": "Empresa ABC S.A.",
    "email": "facturacion@empresa.com"
  },
  "items": [
    { "descripcion": "Servicio de consultoría", "cantidad": 1, "precioUnitario": 500.00, "iva": "15" },
    { "codigo": "PROD-001", "descripcion": "Licencia de software", "cantidad": 3, "precioUnitario": 120.00, "descuento": 30.00, "iva": "15" }
  ],
  "pagos": [{ "metodo": "transferencia", "total": 701.50 }],
  "infoAdicional": [{ "nombre": "Contrato", "valor": "CTR-2026-001" }]
}
```
</details>

<details>
<summary>Factura a consumidor final (total ≤ $50)</summary>

```json
{
  "tipo": "factura",
  "ambiente": "pruebas",
  "establecimiento": "001",
  "puntoEmision": "001",
  "fecha": "2026-07-09T11:30:00-05:00",
  "cliente": { "identificacion": "9999999999999", "nombre": "Consumidor Final", "email": "cliente@ejemplo.com" },
  "items": [{ "descripcion": "Producto varios", "cantidad": 2, "precioUnitario": 15.00, "iva": "15" }],
  "pagos": [{ "metodo": "efectivo", "total": 34.50 }]
}
```
</details>

<details>
<summary>Liquidación de Compra</summary>

```json
{
  "tipo": "liquidacion_compra",
  "ambiente": "pruebas",
  "establecimiento": "001",
  "puntoEmision": "001",
  "fecha": "2026-07-09T09:00:00-05:00",
  "cliente": { "identificacion": "1712345678", "nombre": "Juan Pérez Suárez", "direccion": "Av. Amazonas 123, Quito" },
  "items": [{ "descripcion": "Compra de maíz duro", "cantidad": 50, "precioUnitario": 28.00, "iva": "0" }],
  "pagos": [{ "metodo": "efectivo", "total": 1400.00 }]
}
```
</details>

<details>
<summary>Nota de Crédito</summary>

```json
{
  "tipo": "nota_credito",
  "ambiente": "pruebas",
  "establecimiento": "001",
  "puntoEmision": "001",
  "fecha": "2026-07-09T14:00:00-05:00",
  "cliente": { "identificacion": "1792456789001", "nombre": "Empresa ABC S.A.", "email": "facturacion@empresa.com" },
  "motivo": "Devolución parcial de mercadería en mal estado",
  "documentoModificado": { "tipo": "factura", "numero": "001-001-000000100", "fechaEmision": "2026-06-15T10:00:00-05:00" },
  "items": [{ "descripcion": "Devolución — Licencia de software", "cantidad": 1, "precioUnitario": 120.00, "iva": "15" }],
  "pagos": [{ "metodo": "efectivo", "total": 138.00 }]
}
```
</details>

<details>
<summary>Nota de Débito (sin campo `pagos` — el SRI no lo acepta en ND)</summary>

```json
{
  "tipo": "nota_debito",
  "ambiente": "pruebas",
  "establecimiento": "001",
  "puntoEmision": "001",
  "fecha": "2026-07-09T15:00:00-05:00",
  "cliente": { "identificacion": "0912345001", "nombre": "Distribuidora Sur S.A.", "email": "contabilidad@distribuidorasur.com" },
  "motivo": "Intereses por mora en pago factura junio 2026",
  "documentoModificado": { "tipo": "factura", "numero": "001-001-000000098", "fechaEmision": "2026-06-01T08:00:00-05:00" },
  "items": [{ "descripcion": "Intereses mora — 30 días al 1.5% mensual", "cantidad": 1, "precioUnitario": 85.00, "iva": "15" }]
}
```
</details>

<details>
<summary>Guía de Remisión (no lleva `cliente` ni `pagos` — usa `destinatario` y `transporte`)</summary>

```json
{
  "tipo": "guia_remision",
  "ambiente": "pruebas",
  "establecimiento": "001",
  "puntoEmision": "001",
  "fecha": "2026-07-09T07:00:00-05:00",
  "destinatario": { "identificacion": "0912345001", "nombre": "Distribuidora Sur S.A.", "direccion": "Km 5 Vía Durán-Tambo", "email": "logistica@distribuidorasur.com" },
  "transporte": {
    "dirPartida": "Av. Industrial 456, Guayaquil",
    "motivoTraslado": "Venta",
    "fechaInicio": "2026-07-09T07:00:00-05:00",
    "fechaFin": "2026-07-09T18:00:00-05:00",
    "rucTransportista": "0901234567001",
    "nombreTransportista": "Transportes Rápido S.A.",
    "placa": "ABC-1234",
    "tipoDocSustento": "factura",
    "numeroDocSustento": "001-001-000000100",
    "numeroAutorizacionSustento": "0107202601179245678900110010010000001001234567819",
    "fechaDocSustento": "2026-07-08T10:00:00-05:00"
  },
  "items": [{ "codigo": "CEM-50", "descripcion": "Cemento gris Portland — sacos 50kg", "cantidad": 100, "precioUnitario": 9.50, "iva": "0" }]
}
```
</details>

<details>
<summary>Comprobante de Retención (no usa `cliente`, `items` ni `pagos` — todo va en `retencion`)</summary>

```json
{
  "tipo": "retencion",
  "ambiente": "pruebas",
  "establecimiento": "001",
  "puntoEmision": "001",
  "fecha": "2026-07-09T16:00:00-05:00",
  "retencion": {
    "mes": 7,
    "anio": 2026,
    "identificacion": "1792456789001",
    "nombre": "Empresa ABC S.A.",
    "email": "contabilidad@empresa.com",
    "documentosSustento": [
      {
        "tipoDocumento": "factura",
        "numeroDocumento": "001-001-000000200",
        "fechaEmision": "2026-07-01T10:00:00-05:00",
        "numeroAutorizacion": "0107202601179245678900110010010000002001234567819",
        "formaPago": "transferencia",
        "retenciones": [
          { "tipoImpuesto": "renta", "codigoRetencion": "303", "baseImponible": 1000.00, "porcentaje": 10 },
          { "tipoImpuesto": "iva", "codigoRetencion": "725", "baseImponible": 150.00, "porcentaje": 10 }
        ]
      }
    ]
  }
}
```
</details>

---

## 7. Endpoint legacy — POST /api/v1/api/xml

Para sistemas que **ya generan su propio XML SRI** y no pueden o no quieren cambiar ese proceso. En
integraciones nuevas, usar siempre §5 o §6.

```json
{
  "tipoDocumento": "01",
  "ambiente": "Produccion",
  "xmlBase64": "<XML SRI completo en Base64>",
  "emailCliente": "cliente@empresa.com"
}
```

| Campo | Tipo | Req. | Descripción |
|-------|------|------|-------------|
| `tipoDocumento` | string | ✅ | Código SRI del tipo |
| `ambiente` | string | ✅ | `"Pruebas"` o `"Produccion"` |
| `xmlBase64` | string | ✅ | XML SRI v1.1.0 completo en Base64 |
| `emailCliente` | string | — | Si se omite, Asapp extrae `<emailCliente>` del XML |

**Restricción:** el XML no debe incluir `<emailCliente>` dentro de `<infoFactura>` — el SRI rechaza
ese campo. Siempre pasar el email como campo JSON del request.

**Placa (operadoras de transporte):** si `tipoDocumento` es Factura y la empresa es operadora de
transporte, el XML debe incluir `<placa>` dentro de `<infoFactura>`. Si falta, rechaza `422` /
`"PlacaRequerida"` antes de firmar.

**RUC Proveedor:** ver §14 — aplica igual a este endpoint, inyectado sobre el XML recibido antes de
firmar.

---

## 8. Consulta de estado

Dos variantes — por ID interno de Asapp o por ClaveAcceso SRI (49 dígitos), útil si el sistema
externo no quiere persistir el `comprobanteId` interno:

```
GET /api/v1/comprobantes/{comprobanteId}/estado
GET /api/v1/comprobantes/clave/{claveAcceso}/estado
X-Api-Key: asapp_...
```

Ambas devuelven exactamente la misma estructura:

```json
{
  "comprobanteId": 1847,
  "estadoWorkflow": "Autorizado",
  "estadoGeneral": "Finalizado",
  "numeroAutorizacion": "0805202618021900110010010000001841234567818",
  "fechaAutorizacion": "2026-07-08T14:32:11-05:00",
  "orchestrationId": "a1b2c3d4-...",
  "motivoRechazo": null
}
```

> **Nota:** la `claveAcceso` no se incluye en esta respuesta (solo es parámetro de entrada en la
> variante por ClaveAcceso) — si se necesita correlacionarla, guardarla del lado del integrador
> desde la respuesta del POST de creación.

### `estadoGeneral` — campo principal para lógica de negocio

| Valor | Significado | Acción |
|-------|-------------|--------|
| `EnProceso` | Firmando / enviando / esperando SRI | Seguir polleando |
| `Finalizado` | Autorizado por el SRI ✓ | Flujo completo — email enviado |
| `RequiereAccion` | SRI rechazó o quedó en Timeout | Leer `motivoRechazo` — ver §10 sobre Timeout |
| `Anulado` | Anulado manualmente en el portal | No reintenta |

### `estadoWorkflow` — detalle técnico

```
Generado → Firmado → Enviado → Recibido → Autorizado   (camino exitoso)
                                         → NoAutorizado  (RequiereAccion)
                              → Devuelto                 (RequiereAccion)
                   → Timeout                             (RequiereAccion — ver §10, NO es terminal)
```

`motivoRechazo` solo se llena cuando `estadoWorkflow` es `Devuelto`, `NoAutorizado`, `Rechazado` o
`Timeout`.

### Polling recomendado

No hay un intervalo forzado por el servidor (ver §11 — no hay rate limit hoy), pero como referencia
interna usamos:

```
t+0s → t+5s → t+15s → t+30s → t+60s → t+120s → t+300s (última antes de "revisar manualmente")
```

---

## 9. Descarga de RIDE (PDF) y XML autorizado

```
GET /api/v1/comprobantes/{comprobanteId}/ride
GET /api/v1/comprobantes/clave/{claveAcceso}/ride
GET /api/v1/comprobantes/{comprobanteId}/xml      (⚠️ sin variante por ClaveAcceso todavía)
X-Api-Key: asapp_...
```

Las tres requieren que el comprobante ya esté `Autorizado` (si no, responden 404/422). Devuelven
una **URL firmada (SAS) con expiración fija de 1 hora**, no el archivo directo:

```json
{ "rideUrl": "https://....blob.core.windows.net/...&se=..." }
{ "xmlUrl": "https://....blob.core.windows.net/...&se=..." }
```

Si se necesita el archivo después de que la URL expiró, simplemente volver a pedirla — Asapp
regenera la URL (y el RIDE PDF, si aún no se había generado — se genera "on demand" la primera vez
que se pide).

---

## 10. Reconsulta manual al SRI — y por qué Timeout no es un estado final

```
POST /api/v1/comprobantes/{comprobanteId}/consultar-sri
X-Api-Key: asapp_...
```

**`Timeout` no es terminal.** Puede resolverse a `Autorizado`/`NoAutorizado` de dos formas:

1. **Manual** — este endpoint reconsulta directo al SRI y actualiza el estado si corresponde. Es la
   forma recomendada de "desatascar" un comprobante en `Timeout` sin esperar.
2. **Automática** — un proceso interno de Asapp reconsulta periódicamente los comprobantes
   atascados y, si el SRI sigue sin responder, regenera y reenvía.

**Recomendación: no den por cerrado un comprobante en `Timeout`** — sigan consultando (o llamen a
este endpoint) hasta llegar a un estado realmente terminal: `Autorizado`, `NoAutorizado`,
`Devuelto` o `Anulado`.

Respuesta:
```json
{
  "estadoSri": "AUTORIZADO",
  "estadoAnterior": "Timeout",
  "estadoNuevo": "Autorizado",
  "actualizado": true,
  "numeroAutorizacion": "0805202618021900110010010000001841234567818",
  "fechaAutorizacion": "2026-07-08T14:32:11-05:00",
  "mensajes": []
}
```

No puede llamarse si el comprobante está en `Grabado`, `Autorizado` o `Anulado` — en esos casos no
hay nada que reconsultar.

---

## 11. Rate limiting y volumen

**Hoy no hay rate limit aplicado a los endpoints autenticados con `X-Api-Key`** (creación, estado,
RIDE, XML, reconsulta). Tampoco hay un intervalo de polling forzado. Si el volumen esperado de la
integración es alto, conversar con Asapp antes de salir a producción para evaluar si conviene fijar
algo formalmente.

---

## 12. Email automático

- Se envía **solo cuando el SRI autoriza** el comprobante (`estadoGeneral == "Finalizado"`).
- Para `NoAutorizado`, `Devuelto` o `Timeout` no se envía nada.
- Campo por tipo — v1: `emailCliente` (FAC/LC/NC/ND), `emailDestinatario` (GR), `emailSujetoRetenido`
  (Retención). v2: `cliente.email` / `destinatario.email` / `retencion.email`.
- Múltiples destinatarios: v1 separa con `,` `;` o `|`; v2 solo con `|`.
- Si el campo se omite, no se envía email.

---

## 13. Formas de pago — catálogo completo (Tabla 24 SRI)

| Código SRI | Descripción | Alias de negocio en v2 |
|------------|-------------|--------------------------|
| `01` | Sin utilización del sistema financiero (efectivo) | `efectivo`, `cash` |
| `15` | Compensación de deudas | `compensacion_deudas` |
| `16` | Tarjeta de débito | `tarjeta_debito`, `debito` |
| `17` | Dinero electrónico | `dinero_electronico`, `movil` |
| `18` | Tarjeta prepago | `tarjeta_prepago`, `prepago` |
| `19` | Tarjeta de crédito | `tarjeta_credito`, `credito` |
| `20` | Otros con utilización del sistema financiero | `transferencia`, `otros` |
| `21` | Endoso de títulos | `endoso_titulos` |

v2 tiene alias de negocio para los 8 códigos vigentes del catálogo. v1 sigue aceptando también el
código crudo directo (sin alias), igual que siempre.

---

## 14. `infoAdicional` — campo reservado "RUC Proveedor"

Si la empresa tiene configurado un RUC de proveedor de facturación electrónica (Resolución
NAC-DGERCGC26-00000027, Anexo 26), Asapp agrega automáticamente un campo adicional con
`nombre: "RUC Proveedor"` al XML de todos los tipos de comprobante — **controlado por Asapp, no por
el sistema externo**. Si el request ya incluye un elemento con ese `nombre`, Asapp lo
**sobrescribe**; nunca se duplica ni se respeta el valor enviado. Si la empresa no tiene RUC de
proveedor configurado, el campo no se agrega. Aplica a v1, v2 y al endpoint de XML (§7).

---

## 15. Tipo de identificación (v1 — en v2 se autodetecta, ver §6)

| Código | Documento |
|--------|-----------|
| `"04"` | RUC (13 dígitos) |
| `"05"` | Cédula (10 dígitos) |
| `"06"` | Pasaporte |
| `"07"` | Consumidor final — identificación = `"9999999999999"` |
| `"08"` | Identificación exterior |
| `"09"` | Placa |

### IVA — `codigoPorcentaje` (v1, 2026)

El `codigo` del impuesto IVA siempre es `"2"`. `valor = round(baseImponible × tarifa / 100, 2)`.

| `codigoPorcentaje` | Tarifa | Vigencia |
|--------------------|--------|---------|
| `"0"` | 0% | Siempre válido |
| `"2"` | Exento | Siempre válido |
| `"3"` | No objeto | Siempre válido |
| `"4"` | **15%** | Desde abril 2024 ← usar en 2026 |
| `"6"` | 5% | Bienes específicos |

`codigoPorcentaje: "2"` ya no equivale a 12% IVA. Para cualquier fecha desde 2024 usar `"4"`. El SRI
rechaza con `[52] ERROR EN DIFERENCIAS` si no coincide.

---

## 16. Batch — array JSON (igual para v1 y v2)

Ambos endpoints de creación (§5 y §6) aceptan un array en el body. **Máximo 10 ítems por request.**

Con **exactamente 1 ítem**, responde síncrono (202 o 422) igual que siempre. Con **2 o más**, no
procesa en línea — responde de inmediato con un `batchId`:

```json
{
  "batchId": "a1b2c3d4-...",
  "total": 5,
  "mensaje": "Batch en procesamiento. Consulta el estado en GET /api/v1/api/batches/{batchId}"
}
```

Consultar el resultado:
```
GET /api/v1/api/batches/{batchId}
X-Api-Key: asapp_...
```

```json
{
  "batchId": "a1b2c3d4-...",
  "estado": "Completado",
  "total": 5,
  "procesados": 5,
  "ok": 4,
  "errores": 1,
  "items": [
    { "index": 0, "comprobanteId": 1848, "estado": "Generado", "error": null, "errorCode": null },
    { "index": 1, "comprobanteId": null, "estado": "Error", "error": "Punto de emisión '003' no encontrado.", "errorCode": "PuntoEmisionNotFound" }
  ]
}
```

`estado` es `"Procesando"` mientras el batch corre, `"Completado"` cuando termina (revisar `items`),
o `"Error"` si el batch falló como un todo. Pollear igual que el estado individual (§8).

El endpoint legacy de XML (§7) tiene un comportamiento de batch **distinto** — síncrono, no por
`batchId`: procesa secuencialmente en el mismo request, responde `207 Multi-Status` si hay éxitos y
fallos mezclados, `422` si todos fallaron, y cada ítem de la respuesta incluye `index` (0-based).

---

## 17. Errores de la API

| HTTP | `errorCode` | Causa | Acción |
|------|--------|-------|--------|
| 422 | `TIPO_INVALIDO` (v2) / — (v1 no valida el código crudo) | Valor en `tipo`/`tipoDocumento` no reconocido | Usar valores de la tabla de mapeos |
| 422 | `IVA_INVALIDO` (v2) | Valor en `items[].iva` no reconocido | Usar `15`, `0`, `5`, `exento`, `no_objeto` |
| 422 | `METODO_PAGO_INVALIDO` (v2) | Valor en `pagos[].metodo` no reconocido | Usar uno de los alias de la tabla en §13 |
| 422 | `AMBIENTE_INVALIDO` (v2) | Valor en `ambiente` no reconocido | Usar `pruebas` o `produccion` |
| 422 | `TIPO_IMPUESTO_INVALIDO` (v2) | `retencion...tipoImpuesto` no reconocido | Usar `renta` o `iva` |
| 422 | `CONSUMIDOR_FINAL_LIMITE_EXCEDIDO` | Factura a consumidor final con total > $50.00 | Incluir identificación real del comprador |
| 422 | `PlacaRequerida` | Factura sin `placa` y la empresa es operadora de transporte | Incluir `placa` |
| 422 | `CLAVE_ACCESO_INVALIDA` | `claveAcceso` no tiene 49 dígitos, falla el módulo 11 o no coincide con los datos del comprobante | Recalcular la clave con los mismos datos que envías (RUC de tu empresa en Asapp, fecha, tipo, ambiente, serie, secuencial) |
| 422 | `CLAVE_REQUIERE_SECUENCIAL` | Se envió `claveAcceso` sin `secuencial` | Enviar el `secuencial` con el que se generó la clave |
| 422 | `SECUENCIAL_DUPLICADO` | Número ya existe en ese ambiente/tipo/empresa | No reenviar — usar la ClaveAcceso devuelta en el error |
| 400 | — | JSON malformado, campos requeridos ausentes, batch vacío o >10 ítems | Revisar payload |
| 401 | — | API key ausente, inválida o revocada | Verificar header `X-Api-Key` |
| 404 | — | Establecimiento/punto de emisión no existe, o comprobante no `Autorizado` para RIDE/XML | Verificar en el portal Asapp |
| 500 | — | Error interno Asapp | Reintentar; si persiste, escalar a Asapp |

### Errores frecuentes devueltos por el SRI (en `motivoRechazo` / `mensajeSriOriginal`)

| Mensaje | Causa | Solución |
|---------|-------|----------|
| `[52] ERROR EN DIFERENCIAS` | `codigoPorcentaje`/`iva` incorrecto o `valor ≠ base × tarifa/100` | Usar `"4"` (v1) / `"15"` (v2) para 15% en 2026 |
| `[35] ARCHIVO NO CUMPLE ESTRUCTURA XML` | XML inválido según XSD SRI v1.1.0 | Solo aplica a §7 — validar XML antes de enviar |
| `[56] ERROR ESTABLECIMIENTO CERRADO` | Establecimiento cerrado en el SRI | Activar en el portal del SRI |
| `RUC no existe` | RUC del receptor inactivo | Verificar en portal SRI |
| `Clave de acceso registrada` | Duplicado — ya existe ese comprobante | No reenviar |
| `Fecha de emisión no válida` | `fechaEmision` fuera del rango ±5 días | Corregir fecha |

---

## 18. Invariantes críticas

1. **Asapp genera el XML** (salvo §7) — el sistema externo no necesita conocer ClaveAcceso ni XAdES.
2. **`ambiente` en el request controla el SRI, no la URL.**
3. **Secuenciales atómicos** con `secuencial: null` — Asapp garantiza unicidad por
   `(establecimiento, puntoEmision, tipoDocumento)` bajo concurrencia.
4. **Email solo en autorizado.** `NoAutorizado`, `Devuelto`, `Timeout` no notifican al cliente.
5. **`Timeout` no es terminal** — ver §10.
6. **Fechas en zona Ecuador:** siempre `T<hora>-05:00`.
7. **Fórmula IVA exacta:** `valor = round(base × tarifa / 100, 2)` — $0.01 de diferencia genera `[52]`.
8. **API keys por empresa y por entorno.**
9. **RIDE/XML son URLs firmadas de 1 hora** — no archivos directos; volver a pedir si expiran.
