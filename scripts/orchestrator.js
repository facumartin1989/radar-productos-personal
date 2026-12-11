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
        errores.forEach(e => console.error(` - ${e}`));
        return { aprobado: false, errores };
    }

    console.log('✅ Validador Determinístico aprobado.');
    return { aprobado: true };
}

async function ejecutarAgenteRevisor(codigo, spec) {
    console.log('--- Iniciando Agente Revisor (Gemini) ---');

    const systemInstruction = `Sos un Agente Revisor de código senior especializado en Google Apps Script y automatizaciones.
Tu tarea es auditar el código provisto contra el archivo de especificaciones (SPEC.md) adjunto.
Verificá que cumpla con la estructura de las 3 pestañas, las 13 columnas de Resultados, el cálculo de impuestos/envío, DolarApi y el manejo de errores.
Respondé ÚNICAMENTE en formato JSON: {"aprobado": boolean, "comentarios": ["lista de problemas encontrados o confirmación de éxito"]}`;

    const prompt = `
ARCHIVO DE ESPECIFICACIONES (SPEC.md):
${spec}

CÓDIGO A AUDITAR (Code.gs):
${codigo}
`;

    try {
        return await llamarGemini(prompt, systemInstruction);
    } catch (error) {
        console.error('Error al ejecutar el Agente Revisor:', error);
        return { aprobado: false, comentarios: ['Error interno al ejecutar la revisión con Gemini.'] };
    }
}

async function main() {
    if (!fs.existsSync(CODE_GS_PATH) || !fs.existsSync(SPEC_PATH)) {
        console.error('Error: No se encuentra src/Code.gs o SPEC.md');
        process.exit(1);
    }

    const codigo = fs.readFileSync(CODE_GS_PATH, 'utf8');
    const spec = fs.readFileSync(SPEC_PATH, 'utf8');

    const validacionDet = ejecucionValidadorDeterministico(codigo);
    if (!validacionDet.aprobado) {
        process.exit(1);
    }

    const revisionIa = await ejecutarAgenteRevisor(codigo, spec);
    console.log('Resultado de Revisión por IA:', JSON.stringify(revisionIa, null, 2));

    if (!revisionIa.aprobado) {
        console.error('❌ El Agente Revisor rechazó el código.');
        process.exit(1);
    }

    console.log('🎉 Validación exitosa. Procediendo al despliegue.');
    process.exit(0);
}

main();
