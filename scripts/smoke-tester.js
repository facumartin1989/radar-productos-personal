async function ejecutarPruebaRemota() {
    console.log('--- Iniciando Smoke Tester Post-Deploy ---');
    try {
        const res = await fetch('https://dolarapi.com/v1/dolares/bolsa');
        if (!res.ok) {
            throw new Error(`DolarApi respondió con estado ${res.status}`);
        }
        const data = await res.json();
        if (data.venta && !isNaN(parseFloat(data.venta))) {
            console.log(`✅ Smoke Test PASADO: DolarApi (MEP) responde OK. Cotización venta: $${data.venta}`);
            process.exit(0);
        } else {
            throw new Error('Formato de respuesta inválido de DolarApi');
        }
    } catch (error) {
        console.error('❌ Smoke Test FALLÓ:', error.message);
        process.exit(1);
    }
}

ejecutarPruebaRemota();