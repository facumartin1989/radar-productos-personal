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
          ahora
