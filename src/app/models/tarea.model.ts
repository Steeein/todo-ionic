import { FotoTarea, UbicacionTarea } from './periferico.model';

/** Estado de una tarea respecto del servicio remoto. */
export type EstadoSincronizacion = 'local' | 'pendiente' | 'sincronizada' | 'importada';

/**
 * Tarea de la lista.
 *
 * Unidad 1: identificación, título, descripción y estado.
 * Unidad 2: foto y ubicación capturadas desde los periféricos del dispositivo.
 * Unidad 3: campos de sincronización con el servicio remoto. `idRemoto` es el
 * identificador que asignó la API, y `estadoSync` permite trabajar sin
 * conexión: una tarea creada sin red queda `pendiente` y se envía en la
 * siguiente sincronización.
 */
export interface Tarea {
  id: string;
  titulo: string;
  descripcion: string;
  completada: boolean;
  creadaEn: string;
  foto: FotoTarea | null;
  ubicacion: UbicacionTarea | null;
  idRemoto: string | null;
  estadoSync: EstadoSincronizacion;
  actualizadaEn: string;
  sincronizadaEn: string | null;
}

/** Datos que entrega el formulario para crear o editar una tarea. */
export interface DatosTarea {
  titulo: string;
  descripcion: string;
  foto: FotoTarea | null;
  ubicacion: UbicacionTarea | null;
}
