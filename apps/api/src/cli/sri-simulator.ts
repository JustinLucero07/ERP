import { SriSimulator } from '@erp/localization-ec';

/**
 * Local SRI stand-in for development and demos (no certificate registered in the SRI needed).
 * Point SRI_BASE_URL to it. It never authorizes anything for real: documents carry environment "PRUEBAS".
 */
const port = Number(process.env.SRI_SIMULATOR_PORT ?? 58090);
const sim = await new SriSimulator().start(port);
sim.processingRounds = 1; // first authorization query answers EN PROCESO, like the real service often does
console.log(`Simulador SRI escuchando en ${sim.url} (Recepción y Autorización offline)`);
