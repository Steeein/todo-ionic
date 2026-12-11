import { FotoTarea, UbicacionTarea } from '../models/periferico.model';
import { Tarea } from '../models/tarea.model';

/**
 * Fábricas de datos para las pruebas.
 *
 * Centralizar aquí la construcción de objetos evita que cada prueba repita el
 * modelo completo: cuando el modelo crece —como ocurrió al añadir los campos
 * de sincronización en la Unidad 3— se actualiza un solo lugar en vez de
 * decenas de literales repartidos por la suite. Cada fábrica acepta un objeto
 * parcial, de modo que la prueba sólo escribe lo que de verdad le importa y lo
 * demás queda en valores neutros.
 */

let contador = 0;

export function crearTarea(parcial: Partial<Tarea> = {}): Tarea {
  const ahora = new Date().toISOString();
  contador++;

  return {
    id: `tarea-${contador}`,
    titulo: `Tarea de prueba ${contador}`,
    descripcion: 'Descripción de prueba',
    completada: false,
    creadaEn: ahora,
    foto: null,
    ubicacion: null,
    idRemoto: null,
    estadoSync: 'local',
    actualizadaEn: ahora,
    sincronizadaEn: null,
    ...parcial,
  };
}

export function crearFoto(parcial: Partial<FotoTarea> = {}): FotoTarea {
  return {
    src: 'data:image/jpeg;base64,/9j/prueba',
    formato: 'jpeg',
    capturadaEn: new Date().toISOString(),
    ...parcial,
  };
}

export function crearUbicacion(parcial: Partial<UbicacionTarea> = {}): UbicacionTarea {
  return {
    latitud: -33.447487,
    longitud: -70.673676,
    precisionMetros: 12,
    obtenidaEn: new Date().toISOString(),
    ...parcial,
  };
}

/** Reinicia el contador para que los identificadores sean estables por archivo. */
export function reiniciarFabricas(): void {
  contador = 0;
}
