import { EventoExterno } from '../models/calendario.model';
import { Evento, LugarEvento, Recordatorio } from '../models/evento.model';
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

/**
 * Evento de prueba.
 *
 * Por omisión empieza dentro de dos horas, no "ahora". La diferencia importa
 * más de lo que parece: un evento en el pasado no admite recordatorios —el
 * servicio los descarta a propósito— y media suite fallaría por un motivo que
 * no tiene nada que ver con lo que cada prueba quiere comprobar.
 */
export function crearEvento(parcial: Partial<Evento> = {}): Evento {
  const ahora = new Date();
  const inicio = new Date(ahora.getTime() + 2 * 3_600_000);
  const fin = new Date(inicio.getTime() + 3_600_000);
  contador++;

  return {
    id: `evento-${contador}`,
    titulo: `Evento de prueba ${contador}`,
    descripcion: 'Descripción de prueba',
    inicio: inicio.toISOString(),
    fin: fin.toISOString(),
    todoElDia: false,
    lugar: null,
    foto: null,
    estado: 'programado',
    asistire: true,
    asistentes: [],
    etiquetas: [],
    recordatorios: [],
    origen: 'local',
    idExterno: null,
    calendarioExterno: null,
    idRemoto: null,
    estadoSync: 'local',
    creadoEn: ahora.toISOString(),
    actualizadoEn: ahora.toISOString(),
    sincronizadoEn: null,
    version: 1,
    ...parcial,
  };
}

export function crearLugar(parcial: Partial<LugarEvento> = {}): LugarEvento {
  return {
    nombre: 'Instituto Profesional San Sebastián',
    direccion: 'Lord Cochrane 325, Santiago',
    coordenadas: crearUbicacion(),
    detalle: null,
    ...parcial,
  };
}

export function crearRecordatorio(parcial: Partial<Recordatorio> = {}): Recordatorio {
  return {
    id: 'recordatorio-1',
    minutosAntes: 60,
    programadoPara: new Date(Date.now() + 3_600_000).toISOString(),
    idNotificacion: 12345,
    enviado: false,
    ...parcial,
  };
}

/** Evento en el formato neutro con el que se habla con los calendarios. */
export function crearEventoExterno(parcial: Partial<EventoExterno> = {}): EventoExterno {
  const inicio = new Date(Date.now() + 2 * 3_600_000);
  contador++;

  return {
    id: `externo-${contador}`,
    titulo: `Evento externo ${contador}`,
    descripcion: 'Viene de un calendario',
    inicio: inicio.toISOString(),
    fin: new Date(inicio.getTime() + 3_600_000).toISOString(),
    todoElDia: false,
    lugar: 'Sala 204',
    asistentes: [],
    actualizadoEn: null,
    ...parcial,
  };
}

/** Reinicia el contador para que los identificadores sean estables por archivo. */
export function reiniciarFabricas(): void {
  contador = 0;
}
