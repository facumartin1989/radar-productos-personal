const fs = require('fs');
const path = require('path');

const CODE_GS_PATH = path.join(__dirname, '../src/Code.gs');
const SPEC_PATH = path.join(__dirname, '../SPEC.md');

async function llamarGemini(prompt, systemInstruction) {
    const apiKey = process.env.GEMINI_API_KEY;
    const model = 'gemini-3.5-flash-lite';
    const url = `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent?key=${apiKey}`;

    const body = {
        system_instruction: { parts: [{ text: systemInstruction }] },
        contents: [{ parts: [{ text: prompt }] }],
        generationConfig: {
            temperature: 0.0,
            responseMimeType: 'application/json'
        }
    };

    const response = await fetch(url, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body)
    });

    if (!response.ok) {
        throw new Error(`Error en API de Gemini: ${await response.text()}`);
    }

    const data = await response.json();
    const text = data.candidates?.[0]?.content?.parts?.[0]?.text || '{}';
    return JSON.parse(text);
}

function ejecucionValidadorDeterministico(codigo) {
    console.log('--- Iniciando Validador Determinístico ---');
    const errores = [];

    const regexApiKeys = /(AIzaSy[0-9A-Za-z-_]{33}|apify_api_[0-9A-Za-z]{36})/;
    if (regexApiKeys.test(codigo)) {
        errores.push('Se detectaron posibles API Keys hardcodeadas en el código.');
    }

    if (!codigo.includes('actualizarTipoDeCambio_')) {
        errores.push('Falta la función obligatoria actualizarTipoDeCambio_.');
    }

    const regexColumnas13 = /\.getRange\([\s\S]+?,\s*13\s*\)\.setValues\(/;
    if (!regexColumnas13.test(codigo)) {
        errores.push('No se encontró la escritura de exactamente 13 columnas en la pestaña Resultados.');
    }

    if (errores.length > 0) {
        console.error('❌ Falló el Validador Determinístico:');
        errores.forEach(e =>
