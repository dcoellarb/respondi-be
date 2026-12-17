# Inicio de la integración con la API de Asapp

COELLAR BURBANO DANIEL SEBASTIAN — RUC `0102981693001`

La referencia completa está en `1_asapp-api.md`. Esta hoja reúne tus datos y lo que cambia en tu caso.

## 1. Tu ambiente de pruebas (staging)

| Dato | Valor |
|---|---|
| Portal | https://app-dev.asapp.com.ec |
| Usuario | `dcoellar@gmail.com` (la contraseña temporal llega por separado) |
| Base URL de la API | `https://electronic-api-dev.asapp.com.ec` |
| Autenticación | Cabecera `X-Api-Key`. La key llega por separado |
| Establecimiento y punto de emisión | `001` – `001` |
| Ambiente | Envía siempre `"pruebas"` |

## 2. Antes de programar

1. Entra al portal, cambia la contraseña y acepta el aviso de datos.
2. En **Administración → Empresa → Certificados**, carga tu certificado de firma (`.p12`). Sin él no se puede firmar ni enviar al SRI.
3. En **Administración → Empresa → Logo**, carga tu logo (opcional, sale en el RIDE).

Si necesitas otra API key, la generas en **Administración → Empresa → Integraciones**.

## 3. Tu plan

- Hasta **20 comprobantes al mes**.
- **Factura y nota de crédito.** La guía describe además otros tipos, que tu plan no incluye.
- Un usuario y un establecimiento.

## 4. Primer ejemplo

```bash
curl -X POST https://electronic-api-dev.asapp.com.ec/api/v2/api/comprobantes \
  -H "X-Api-Key: TU_API_KEY" \
  -H "Content-Type: application/json" \
  -d '{
    "tipo": "factura",
    "ambiente": "pruebas",
    "establecimiento": "001",
    "puntoEmision": "001",
    "fecha": "AAAA-MM-DDT10:00:00-05:00",
    "cliente": { "identificacion": "9999999999999", "nombre": "Consumidor Final" },
    "items": [{ "descripcion": "Servicio de prueba", "cantidad": 1, "precioUnitario": 10.00, "iva": "15" }],
    "pagos": [{ "metodo": "efectivo", "total": 11.50 }]
  }'
```

Cambia `AAAA-MM-DD` por la fecha de hoy. Luego consulta el resultado (§8) y descarga el RIDE y el XML (§9).

## 5. Importante

- La emisión es asíncrona: la respuesta `202` no significa autorizado. Consulta el estado.
- **Si un comprobante queda en `Timeout`, reconsúltalo tú** con `consultar-sri` (§10). En tu cuenta no hay reconsulta automática, aunque la guía la mencione. No vuelvas a emitir el mismo documento por ese motivo.
- Usa el formato **v2** (§6).

## 6. Paso a producción

Se coordina con Asapp cuando las pruebas estén aprobadas. Cambian la URL (`https://electronic-api.asapp.com.ec`), la API key y `"ambiente": "produccion"`, y vuelves a cargar tu certificado. Antes hay que acordar desde qué secuencial se empieza. No emitas en producción sin esa coordinación.
