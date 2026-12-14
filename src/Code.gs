/**
 * Radar Personal Multipropósito (ML AR + AliExpress + Shein)
 * Motor: Google Apps Script + Apify REST + Gemini API + DolarApi
 */

function onOpen() {
  SpreadsheetApp.getUi()
    .createMenu('Radar de Compras')
    .addItem('Ejecutar búsquedas activas', 'ejecutarRadar')
    .addItem('Actualizar tipo de cambio ahora', 'actualizarTipoDeCambioManual')
    .addSeparator()
    .addItem('Activar alerta diaria (08:00 hs)', 'crearTriggerDiario')
    .addToUi();
}

function getConfig_() {
  const sheet = SpreadsheetApp.getActiveSpreadsheet().getSheetByName('Config');
  const data = sheet.getRange('A2:B20').getValues();
  const cfg = {};
  data.forEach(([k, v]) => {
    if (k) cfg[String(k).trim()] = v;
  });
  return cfg;
}

function actualizarTipoDeCambioManual() {
  const nuevoTc = actualizarTipoDeCambio_();
  const ui = SpreadsheetApp.getUi();
  if (nuevoTc) {
    ui.alert(`Tipo de cambio actualizado correctamente a $${nuevoTc}.`);
  } else {
    ui.alert('No se pudo obtener la cotización en este momento. Se mantiene el valor actual en Config.');
  }
}

function actualizarTipoDeCambio_() {
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  const sheetConfig = ss.getSheetByName('Config');
  const cfg = getConfig_();

  // Valores válidos en DolarApi: 'bolsa' (MEP), 'tarjeta', 'oficial', 'blue', 'cripto'
  const tipoDolar = String(cfg.TIPO_DOLAR || 'bolsa').trim().toLowerCase();
  const url = `https://dolarapi.com/v1/dolares/${tipoDolar}`;

  try {
    const res = UrlFetchApp.fetch(url, { muteHttpExceptions: true });
    if (res.getResponseCode() >= 300) {
      Logger.log(`Error DolarApi (${tipoDolar}): ${res.getContentText()}`);
      return null;
    }

    const data = JSON.parse(res.getContentText());
    const cotizacion = Number(data.venta);
    if (!cotizacion || isNaN(cotizacion)) return null;

    const claves = sheetConfig.getRange('A2:A20').getValues();
    for (let i = 0; i < claves.length; i++) {
      if (String(claves[i][0]).trim() === 'TC_USD_ARS') {
        sheetConfig.getRange(i + 2, 2).setValue(cotizacion);
        break;
      }
    }

    return cotizacion;
  } catch (e) {
    Logger.log(`Excepción DolarApi: ${e.message}`);
    return null;
  }
}

function ejecutarRadar() {
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  const sheetBusq = ss.getSheetByName('Busquedas');
  const sheetRes = ss.getSheetByName('Resultados');

  actualizarTipoDeCambio_();
  const cfg = getConfig_();

  const tc = Number(cfg.TC_USD_ARS) || 1200;
  const maxItems = Number(cfg.MAX_ITEMS) || 15;
  const filas = sheetBusq.getDataRange().getValues();
  const oportunidades = [];

  for (let i = 1; i < filas.length; i++) {
    const [id, activo, query, criterios, precioTopeUsd, usarML, usarAli, usarShein] = filas[i];
    if (!activo || !query) continue;

    let candidatos = [];

    if (usarML && cfg.ACTOR_ML) {
      const itemsML = buscarEnApify_(cfg.ACTOR_ML, {
        keyword: query,
        country: 'https://listado.mercadolibre.com.ar/',
        maxItems: maxItems
      }, cfg.APIFY_TOKEN);
      candidatos = candidatos.concat(normalizarItems_(itemsML, 'Mercado Libre', 'ARS', tc));
    }

    if (usarAli && cfg.ACTOR_ALIEXPRESS) {
      const itemsAli = buscarEnApify_(cfg.ACTOR_ALIEXPRESS, {
        searchTerm: query,
        maxItems: maxItems
      }, cfg.APIFY_TOKEN);
      candidatos = candidatos.concat(normalizarItems_(itemsAli, 'AliExpress', 'USD', tc));
    }

    if (usarShein && cfg.ACTOR_SHEIN) {
      const itemsShein = buscarEnApify_(cfg.ACTOR_SHEIN, {
        keyword: query,
        maxItems: maxItems
      }, cfg.APIFY_TOKEN);
      candidatos = candidatos.concat(normalizarItems_(itemsShein, 'Shein', 'USD', tc));
    }

    if (candidatos.length === 0) continue;

    const evaluados = evaluarConGemini_(
      { id, query, criterios, precioTopeUsd },
      candidatos,
      cfg
    );

    const ahora = new Date();
    const filasNuevas = evaluados
      .sort((a, b) => b.puntaje - a.puntaje)
      .map(item => {
        const precioFinalUsd = Number(item.precio_final_est_usd || item.precio_usd || 0);
        if (item.puntaje >= 4 && item.veredicto === 'OPORTUNIDAD') {
          oportunidades.push({ busqueda: query, ...item, precio_final_est_usd: precioFinalUsd });
        }
        return [
          ahora,
          id,
          item.tienda,
          item.titulo,
          item.precio_orig,
          item.moneda,
          item.precio_usd,
          precioFinalUsd,
          Math.round(precioFinalUsd * tc),
          item.puntaje,
          item.veredicto,
          item.analisis_ia,
          item.link
        ];
      });

    if (filasNuevas.length > 0) {
      sheetRes.getRange(sheetRes.getLastRow() + 1, 1, filasNuevas.length, 13).setValues(filasNuevas);
    }

    sheetBusq.getRange(i + 1, 9).setValue(ahora);
  }

  if (oportunidades.length > 0 && cfg.EMAIL_ALERTA) {
    enviarAlertaMail_(oportunidades, cfg.EMAIL_ALERTA);
  }
}

function buscarEnApify_(actorId, payload, token) {
  const url = `https://api.apify.com/v2/acts/${actorId}/run-sync-get-dataset-items?token=${token}&timeout=120`;
  const options = {
    method: 'post',
    contentType: 'application/json',
    payload: JSON.stringify(payload),
    muteHttpExceptions: true
  };

  try {
    const res = UrlFetchApp.fetch(url, options);
    if (res.getResponseCode() >= 300) {
      Logger.log(`Error Apify (${actorId}): ${res.getContentText()}`);
      return [];
    }
    const json = JSON.parse(res.getContentText());
    return Array.isArray(json) ? json : [];
  } catch (e) {
    Logger.log(`Excepción Apify (${actorId}): ${e.message}`);
    return [];
  }
}

function normalizarItems_(items, tienda, monedaDefault, tc) {
  return items.map(it => {
    const precioStr = String(it.nuevoPrecio || it.price || it.precio || 0).replace(',', '.');
    const precioRaw = Number(precioStr.replace(/[^0-9.]/g, ''));
    const envioStr = String(it.shipping || it.envio || 0).replace(',', '.');
    const envioRaw = it.envioGratis ? 0 : Number(envioStr.replace(/[^0-9.]/g, ''));
    const moneda = it.Moneda || it.currency || monedaDefault;
    const precioUsd = moneda === 'ARS' ? Number((precioRaw / tc).toFixed(2)) : precioRaw;
    const envioUsd = moneda === 'ARS' ? Number((envioRaw / tc).toFixed(2)) : envioRaw;

    return {
      tienda: tienda,
      titulo: it.articuloTitulo || it.title || it.titulo || 'Sin título',
      precio_orig: precioRaw,
      moneda: moneda,
      precio_usd: precioUsd,
      envio_usd: envioUsd,
      envio_gratis: Boolean(it.envioGratis),
      cuotas: it.installments || 'N/D',
      compra_internacional: Boolean(it.esCompraInternacional),
      rating: it.produtoReviews || it.rating || it.calificacion || 'N/D',
      ventas: it.cantidadVendida ?? it.sold ?? it.ventas ?? 'N/D',
      vendedor: it.Vendedor || it.seller || it.vendedor || 'N/D',
      es_tienda_oficial: Boolean(it.esTiendaOficial || it.officialStore || it.tienda_oficial),
      link: it.zProductoLink || it.url || it.link || ''
    };
  }).filter(x => x.precio_orig > 0 && x.link);
}

function evaluarConGemini_(busqueda, candidatos, cfg) {
  const model = cfg.GEMINI_MODEL || 'gemini-3.5-flash-lite';
  const url = `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent?key=${cfg.GEMINI_API_KEY}`;

  const prompt = `
Sos un analista de compras y comercio exterior especializado en Argentina.
Evaluá esta lista de productos candidatos contra los criterios del usuario y devolvé un ranking limpio.

DATOS DE LA BÚSQUEDA:
- Producto buscado: "${busqueda.query}"
- Criterios del usuario: "${busqueda.criterios}"
- Precio tope deseado (costo final puesto en Argentina, USD): ${busqueda.precioTopeUsd || 'Sin tope'}

REGLAS DE FILTRADO ESTRICTO (DESCARTAR AUTOMÁTICAMENTE):
1. Accesorios, repuestos, cables, fundas o adaptadores que no sean el producto principal buscado.
2. Productos usados o reacondicionados, salvo que el usuario lo permita explícitamente en sus criterios.
3. Publicaciones con señales de estafa o baja confiabilidad: precio sospechosamente bajo en marcas reconocidas, 0 ventas con rating inexistente en tiendas internacionales, o calificación menor a 4.0.
4. Ítems cuyo COSTO FINAL ESTIMADO EN ARGENTINA supere en más de un 20% el precio tope (si hay tope definido).

REGLAS PARA CALCULAR EL COSTO FINAL ESTIMADO EN ARGENTINA ("precio_final_est_usd"):
- Mercado Libre (local): precio_usd + envio_usd. No suma impuestos de importación.
- AliExpress / Shein (internacional):
  a) Base CIF = precio_usd + envio_usd (si envio_usd es 0 y no aclara envío gratis, asumí un envío conservador de USD 8 en AliExpress / USD 10 en Shein y aclaralo en analisis_ia).
  b) Impuestos estimados en Argentina:
     - Régimen Courier / Pequeños Envíos (referencia por defecto para compras rápidas): hasta USD 400 suma 21% de IVA sobre la base CIF. Si supera USD 400, suma 50% sobre el excedente además del IVA.
     - Si el producto es de muy bajo valor (menor a USD 50) y suele venir por Correo Argentino (Puerta a Puerta), considerá la franquicia de USD 50 (0% impuesto hasta USD 50, solo tasa de correo ~USD 6; 50% sobre el excedente).
  c) Redondeá "precio_final_est_usd" a 2 decimales y usá ESE valor (no el precio publicado) para comparar contra el precio tope y contra Mercado Libre.

REGLAS DE PUNTAJE (1 a 5):
- 5 (OPORTUNIDAD): Cumple todos los criterios, excelente reputación (tienda oficial o muchas ventas + rating alto) y precio_final_est_usd por debajo del tope o claramente mejor que las alternativas.
- 4 (BUENA OPCION): Cumple criterios y reputación sólida, precio_final_est_usd dentro del tope.
- 3 (REVISAR): Cumple parcialmente, reputación intermedia/pocas reseñas, o precio apenas por encima del tope.
- 1-2 (DESCARTAR): Mala relación precio-calidad puesta en Argentina o riesgo de vendedor.
- Desempate: si Mercado Libre cuesta hasta 10% más que el costo final importado, preferí Mercado Libre por entrega inmediata y garantía local.

CANDIDATOS (JSON):
${JSON.stringify(candidatos)}

Devolvé ÚNICAMENTE un array JSON con los mejores candidatos (máximo 8, ordenados de mejor a peor) con esta estructura exacta:
[
  {
    "tienda": "string",
    "titulo": "string",
    "precio_orig": number,
    "moneda": "string",
    "precio_usd": number,
    "precio_final_est_usd": number,
    "puntaje": number,
    "veredicto": "OPORTUNIDAD" | "BUENA OPCION" | "REVISAR" | "DESCARTAR",
    "analisis_ia": "string de hasta 160 caracteres indicando reputación, costo final estimado y por qué conviene o no",
    "link": "string"
  }
]`;

  const body = {
    contents: [{ parts: [{ text: prompt }] }],
    generationConfig: {
      temperature: 0.15,
      responseMimeType: 'application/json'
    }
  };

  try {
    const res = UrlFetchApp.fetch(url, {
      method: 'post',
      contentType: 'application/json',
      payload: JSON.stringify(body),
      muteHttpExceptions: true
    });

    if (res.getResponseCode() >= 300) {
      Logger.log(`Error Gemini: ${res.getContentText()}`);
      return [];
    }

    const data = JSON.parse(res.getContentText());
    const text = data.candidates?.[0]?.content?.parts?.[0]?.text || '[]';
    return JSON.parse(text);
  } catch (e) {
    Logger.log(`Excepción Gemini: ${e.message}`);
    return [];
  }
}

function enviarAlertaMail_(oportunidades, email) {
  const itemsHtml = oportunidades.map(op =>
    `<li><b>[${op.tienda}] ${op.titulo}</b> — Costo final est.: USD ${op.precio_final_est_usd} (Puntaje: ${op.puntaje}/5)<br>
     <i>${op.analisis_ia}</i> — <a href="${op.link}">Ver publicación</a></li>`
  ).join('');

  MailApp.sendEmail({
    to: email,
    subject: `Radar de Compras: ${oportunidades.length} oportunidad(es) detectada(s)`,
    htmlBody: `<h3>Oportunidades encontradas hoy</h3><ul>${itemsHtml}</ul>`
  });
}

function crearTriggerDiario() {
  ScriptApp.getProjectTriggers().forEach(t => {
    if (t.getHandlerFunction() === 'ejecutarRadar') ScriptApp.deleteTrigger(t);
  });
  ScriptApp.newTrigger('ejecutarRadar')
    .timeBased()
    .everyDays(1)
    .atHour(8)
    .create();
  SpreadsheetApp.getUi().alert('Trigger diario activado para las 08:00 hs.');
}
