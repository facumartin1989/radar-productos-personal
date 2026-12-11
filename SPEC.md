# Contrato del Radar de Compras (SPEC.md)

Este documento define la arquitectura y reglas innegociables para el Agente Desarrollador y el Agente Revisor. Cualquier cambio que viole estas especificaciones debe ser rechazado.

## 1. Google Sheets Structure
El script debe interactuar con el libro "Radar_Productos_Personal" que contiene exactamente 3 pestañas:

### Pestaña A: "Busquedas"
Columnas (A a I):
- A: ID (Texto)
- B: Activo (Checkbox TRUE/FALSE)
- C: Producto / Código (Texto)
- D: Criterios (Lenguaje Natural)
- E: Precio Tope (USD) (Número)
- F: ML (Checkbox TRUE/FALSE)
- G: AliExpress (Checkbox TRUE/FALSE)
- H: Shein (Checkbox TRUE/FALSE)
- I: Última Ejecución (Timestamp)

### Pestaña B: "Resultados"
Columnas (A a M) en orden estricto:
1. Fecha (Timestamp)
2. ID_Busqueda (Texto)
3. Tienda (Texto: "Mercado Libre", "AliExpress", "Shein")
4. Titulo (Texto)
5. Precio_Orig (Número)
6. Moneda (Texto: "ARS" o "USD")
7. Precio_USD (Número)
8. Precio_Final_Est_USD (Número - Costo calculado puesto en Argentina)
9. Precio_ARS (Número - Calculado como Precio_Final_Est_USD * TC_USD_ARS)
10. Puntaje (Número entero 1 a 5)
11. Veredicto (Texto: "OPORTUNIDAD", "BUENA OPCION", "REVISAR", "DESCARTAR")
12. Analisis_IA (Texto breve justificando)
13. Link (URL)

### Pestaña C: "Config"
Tabla de dos columnas (A: Clave, B: Valor). Claves obligatorias:
- TC_USD_ARS (Tipo de cambio vigente)
- APIFY_TOKEN (Token de Apify)
- GEMINI_API_KEY (API Key de Google AI)
- GEMINI_MODEL (Modelo a usar, ej: gemini-2.5-flash)
- ACTOR_ML (ID del Actor de Apify para ML)
- ACTOR_ALIEXPRESS (ID del Actor de Apify para AliExpress)
- ACTOR_SHEIN (ID del Actor de Apify para Shein)
- MAX_ITEMS (Límite de ítems por búsqueda)
- EMAIL_ALERTA (Email destino para alertas)
- TIPO_DOLAR (Tipo de dólar para cotización, por defecto "bolsa")

## 2. Reglas de Negocio y Cálculo (Obligatorias para Gemini)
1. Descartar accesorios, repuestos genéricos o productos usados (salvo excepciones explícitas).
2. Calcular el "Precio_Final_Est_USD" sumando envío estimado e impuestos de importación para Argentina (Régimen Courier/Pequeños Envíos o Puerta a Puerta según corresponda).
3. Penalizar vendedores con reputación dudosa o sin calificaciones.
4. El script de Apps Script debe utilizar DolarApi.com para mantener actualizado el tipo de cambio MEP ("bolsa") antes de cada ejecución.

## 3. Estándares de Código Apps Script
1. Todo acceso a APIs externas (Apify, Gemini, DolarApi) debe estar envuelto en bloques `try/catch` con logging adecuado (`Logger.log`).
2. No se permiten API Keys hardcodeadas en el código; deben leerse de la pestaña Config o de las propiedades del proyecto.
3. El manejo de arrays bidimensionales para escribir en la hoja debe coincidir exactamente con el conteo y orden de las 13 columnas.
4. Debe incluirse la función `actualizarTipoDeCambio_` y ser invocada al inicio de la ejecución principal.