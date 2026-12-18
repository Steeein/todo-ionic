/**
 * Contratos del subsistema de notificaciones.
 *
 * Conviene separar desde el modelo los dos mecanismos que pide el enunciado,
 * porque se parecen en la pantalla pero no se parecen en nada por dentro:
 *
 *  - **Push** (`@capacitor/push-notifications` sobre Firebase Cloud
 *    Messaging): el mensaje nace en un servidor y viaja por la red. Sirve para
 *    avisar de lo que la aplicación no puede saber sola, como que el
 *    organizador canceló un evento. Exige registro, token y conexión.
 *  - **Locales** (`@capacitor/local-notifications`): el mensaje lo programa el
 *    propio teléfono para una hora futura. Sirve para los recordatorios por
 *    proximidad, que la aplicación sí puede calcular sola. Funcionan sin red y
 *    con la aplicación cerrada.
 *
 * Los recordatorios de eventos usan notificaciones locales a propósito: hacer
 * depender de la red el aviso de "tu evento empieza en 30 minutos" sería
 * frágil justo cuando más importa.
 */

/** Resultado de pedir el permiso de notificaciones al sistema operativo. */
export type EstadoPermisoNotificacion = 'concedido' | 'denegado' | 'no-solicitado' | 'no-disponible';

/** Canal por el que llegó o se programó un aviso. */
export type CanalNotificacion = 'push' | 'local' | 'navegador';

/** Aviso recibido o programado, en el formato propio de la aplicación. */
export interface AvisoNotificacion {
  id: string;
  canal: CanalNotificacion;
  titulo: string;
  cuerpo: string;
  /** Instante en que llegó (push) o para el que está programado (local). */
  fecha: string;
  /** Evento al que se refiere, si lo hay. Permite abrirlo al tocar el aviso. */
  eventoId: string | null;
  /** Carga útil completa tal como la entregó el proveedor. */
  datos: Record<string, string>;
  leido: boolean;
}

/**
 * Preferencias de notificación del usuario, parte de su perfil.
 *
 * El enunciado pide "perfiles de usuario que permitan gestionar sus eventos y
 * preferencias de notificación". Estas preferencias se consultan **antes** de
 * programar cada recordatorio: una preferencia que sólo se mira al guardarla
 * deja de aplicarse a lo ya programado, que es el error habitual.
 */
export interface PreferenciasNotificacion {
  /** Interruptor general. En `false` no se programa ni se muestra nada. */
  activas: boolean;
  /** Recordatorios por proximidad del evento. */
  recordatorios: boolean;
  /** Anticipaciones por omisión, en minutos, para los eventos nuevos. */
  minutosPorOmision: number[];
  /** Avisos push de cambios de estado (cancelaciones, cambios de hora). */
  cambiosDeEvento: boolean;
  /** Resumen diario de los eventos del día. */
  resumenDiario: boolean;
  /** Hora del resumen diario en formato `HH:mm`, hora local. */
  horaResumen: string;
  /** No molestar: franja en que no suena nada, en formato `HH:mm`. */
  silencioDesde: string;
  silencioHasta: string;
}

/** Valores de partida razonables para una cuenta nueva. */
export const PREFERENCIAS_NOTIFICACION_INICIALES: PreferenciasNotificacion = {
  activas: true,
  recordatorios: true,
  minutosPorOmision: [60, 10],
  cambiosDeEvento: true,
  resumenDiario: false,
  horaResumen: '08:00',
  silencioDesde: '23:00',
  silencioHasta: '07:00',
};

/** Estado del registro en el servicio push, para mostrarlo en Diagnóstico. */
export interface EstadoPush {
  disponible: boolean;
  registrado: boolean;
  permiso: EstadoPermisoNotificacion;
  /** Token de FCM. Se muestra truncado: completo identifica al dispositivo. */
  token: string | null;
  ultimoError: string | null;
}
