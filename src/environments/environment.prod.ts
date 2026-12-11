/**
 * Configuración de producción.
 *
 * La diferencia relevante para la seguridad es `nivelRegistro: 'aviso'`: los
 * mensajes de depuración dejan de emitirse, de modo que la consola del
 * dispositivo del usuario final no expone el flujo interno de la aplicación ni
 * identificadores que ayuden a un atacante a entender su funcionamiento.
 */
export const environment = {
  production: true,

  api: {
    url: 'https://jsonplaceholder.typicode.com',
    tiempoMaximoMs: 8_000,
    reintentos: 2,
    limiteImportacion: 10,
  },

  nivelRegistro: 'aviso' as const,
};
