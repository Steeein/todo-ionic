import { FotoTarea, UbicacionTarea } from './periferico.model';

/**
 * Modelo del evento, pieza central de la evaluación de cierre.
 *
 * La aplicación venía gestionando tareas (Unidades 1 a 3). El examen pide
 * gestionar **eventos y actividades**, que no son lo mismo: una tarea ocurre
 * "alguna vez" y un evento ocurre **en un instante concreto**. Esa diferencia
 * es la que habilita todo lo demás que pide el enunciado:
 *
 *  - si hay un instante, hay **proximidad**, y por lo tanto recordatorios y
 *    notificaciones push que se programan por anticipación (`recordatorios`);
 *  - si hay un instante y una duración, el evento se puede **exportar a un
 *    calendario externo** (`inicio`, `fin`, `todoElDia` son exactamente los
 *    campos que exigen Google Calendar, Microsoft Graph y el formato ICS);
 *  - si vino de fuera, hay que poder volver a reconocerlo para no duplicarlo
 *    al importar dos veces (`origen`, `idExterno`, `calendarioExterno`).
 *
 * Las fechas se guardan siempre como cadena ISO 8601 en UTC. Guardar objetos
 * `Date` dentro de la bodega obligaría a revivirlos tras `JSON.parse`, y
 * guardar hora local haría que un evento cambiara de hora al viajar: ambos
 * errores son clásicos y ambos se evitan fijando el formato en el modelo.
 */

/** Foto del evento. Es el mismo contrato que usa la cámara desde la Unidad 2. */
export type FotoEvento = FotoTarea;

/** Coordenadas obtenidas del GPS. Mismo contrato que la Unidad 2. */
export type CoordenadasEvento = UbicacionTarea;

/** Situación del evento respecto del momento actual o de la voluntad del organizador. */
export type EstadoEvento = 'programado' | 'en-curso' | 'finalizado' | 'cancelado';

/**
 * De dónde salió el evento.
 *
 * Importa para la interfaz (un evento importado se muestra con su distintivo)
 * y para la sincronización: los importados no se vuelven a enviar al mismo
 * calendario del que vinieron, porque eso los duplicaría.
 */
export type OrigenEvento = 'local' | 'google' | 'outlook' | 'ics';

/** Estado del evento respecto del servicio remoto. */
export type EstadoSincronizacionEvento = 'local' | 'pendiente' | 'sincronizado' | 'importado';

/**
 * Lugar del evento.
 *
 * `nombre` y `direccion` son texto libre que escribe el usuario;
 * `coordenadas` lo entrega el GPS del dispositivo, y `detalle` lo completa
 * `LugarService` consultando una API externa de geocodificación. Los tres
 * pueden faltar por separado: un evento en línea no tiene dirección, y un
 * evento creado sin red no tiene detalle hasta que haya conexión.
 */
export interface LugarEvento {
  nombre: string;
  direccion: string;
  coordenadas: CoordenadasEvento | null;
  /** Texto descriptivo devuelto por la API de lugares (comuna, región, país). */
  detalle: string | null;
}

/**
 * Recordatorio programado para un evento.
 *
 * `minutosAntes` es lo que elige el usuario; `programadoPara` es el instante
 * ya calculado, que se guarda para poder reprogramar los recordatorios tras
 * reiniciar el teléfono sin tener que recalcular desde el evento.
 *
 * `idNotificacion` es un entero porque los plugins de notificaciones locales
 * de Android e iOS identifican cada notificación con un número de 32 bits, no
 * con una cadena. Se deriva del identificador del evento mediante un hash
 * estable (`NotificacionesService.idNumerico`), de modo que reprogramar un
 * recordatorio reemplaza al anterior en lugar de acumular duplicados.
 */
export interface Recordatorio {
  id: string;
  minutosAntes: number;
  programadoPara: string;
  idNotificacion: number;
  enviado: boolean;
}

/** Evento tal como queda guardado en el dispositivo. */
export interface Evento {
  id: string;
  titulo: string;
  descripcion: string;

  /** Instante de inicio en ISO 8601 (UTC). */
  inicio: string;
  /** Instante de término en ISO 8601 (UTC). Nunca anterior a `inicio`. */
  fin: string;
  todoElDia: boolean;

  lugar: LugarEvento | null;
  foto: FotoEvento | null;

  estado: EstadoEvento;
  /** Si el usuario confirmó asistencia. El enunciado pide "asistir a eventos". */
  asistire: boolean;
  /** Correos de las personas invitadas; viajan a los calendarios externos. */
  asistentes: string[];
  etiquetas: string[];

  recordatorios: Recordatorio[];

  origen: OrigenEvento;
  /** Identificador del evento en el calendario externo del que vino o al que se exportó. */
  idExterno: string | null;
  /** Calendario externo asociado (por ejemplo, `primary` en Google). */
  calendarioExterno: string | null;

  idRemoto: string | null;
  estadoSync: EstadoSincronizacionEvento;

  creadoEn: string;
  actualizadoEn: string;
  sincronizadoEn: string | null;

  /**
   * Contador que aumenta con cada escritura. La sincronización en tiempo real
   * entre dispositivos del mismo usuario compara versiones antes de aplicar un
   * cambio recibido, de modo que un mensaje que llega tarde no pisa una
   * edición más nueva.
   */
  version: number;
}

/** Datos que entrega el formulario para crear o editar un evento. */
export interface DatosEvento {
  titulo: string;
  descripcion: string;
  inicio: string;
  fin: string;
  todoElDia: boolean;
  lugar: LugarEvento | null;
  foto: FotoEvento | null;
  asistentes: string[];
  etiquetas: string[];
  /** Minutos de anticipación de los recordatorios que pidió el usuario. */
  minutosRecordatorio: number[];
}

/** Criterios de filtrado de la lista. */
export type FiltroEventos = 'proximos' | 'hoy' | 'pasados' | 'todos';

/** Resumen que alimenta los distintivos de la cabecera. */
export interface ResumenEventos {
  total: number;
  proximos: number;
  hoy: number;
  pendientesDeSincronizar: number;
  conRecordatorio: number;
}
