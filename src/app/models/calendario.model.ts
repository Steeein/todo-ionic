/**
 * Contratos de la integración con calendarios externos.
 *
 * El enunciado pide sincronizar con Google Calendar y con Outlook Calendar.
 * Son dos APIs distintas (Google Calendar API v3 y Microsoft Graph v1.0) con
 * dos formatos de evento distintos, así que la aplicación no habla ninguno de
 * los dos directamente: define aquí un formato propio, `EventoExterno`, y cada
 * proveedor se encarga de traducir en ambos sentidos.
 *
 * El beneficio es concreto: `CalendarioService` tiene una sola ruta de
 * importación y una sola de exportación; añadir un tercer proveedor (Apple
 * Calendar por CalDAV, por ejemplo) es escribir un traductor más y no tocar ni
 * la sincronización ni la interfaz. Es el patrón "Adapter", y está descrito en
 * el informe como uno de los patrones centrales del trabajo.
 */

/** Proveedores soportados. `ics` es el archivo estándar RFC 5545. */
export type ProveedorCalendario = 'google' | 'outlook' | 'ics';

/**
 * Evento en el formato neutro de la aplicación.
 *
 * Es deliberadamente pequeño: sólo los campos que los tres proveedores
 * entienden. Lo que es propio de uno (los colores de Google, las categorías de
 * Outlook) se deja fuera, porque un campo que sólo la mitad de los proveedores
 * respeta genera diferencias silenciosas al sincronizar.
 */
export interface EventoExterno {
  /** Identificador en el proveedor. Ausente al crear un evento nuevo. */
  id: string | null;
  titulo: string;
  descripcion: string;
  /** ISO 8601. Para eventos de todo el día, sólo la fecha (`YYYY-MM-DD`). */
  inicio: string;
  fin: string;
  todoElDia: boolean;
  lugar: string;
  asistentes: string[];
  /** Última modificación según el proveedor; se usa para resolver conflictos. */
  actualizadoEn: string | null;
}

/** Credenciales de acceso a un proveedor, guardadas cifradas en el dispositivo. */
export interface CredencialCalendario {
  proveedor: ProveedorCalendario;
  /** Token OAuth 2.0 de portador. Nunca se escribe en el registro. */
  token: string;
  /** Instante de expiración en ISO 8601; vencido, se pide reconexión. */
  expiraEn: string | null;
  /** Calendario de destino (`primary` en Google, `calendar` en Graph). */
  calendario: string;
  cuenta: string;
}

export type CodigoCalendario =
  | 'ok'
  | 'sin-credencial'
  | 'credencial-vencida'
  | 'sin-conexion'
  | 'rechazado'
  | 'formato-invalido'
  | 'error';

/** Resultado de importar eventos desde un calendario externo. */
export interface ResultadoImportacionCalendario {
  ok: boolean;
  codigo: CodigoCalendario;
  mensaje: string;
  proveedor: ProveedorCalendario;
  /** Eventos nuevos que se agregaron a la base local. */
  importados: number;
  /** Eventos que ya estaban (mismo `idExterno`) y por lo tanto se omitieron. */
  omitidos: number;
  /** Eventos que llegaron mal formados y se descartaron. */
  descartados: number;
}

/** Resultado de exportar eventos locales hacia un calendario externo. */
export interface ResultadoExportacionCalendario {
  ok: boolean;
  codigo: CodigoCalendario;
  mensaje: string;
  proveedor: ProveedorCalendario;
  enviados: number;
  fallidos: number;
}

/** Estado de conexión de un proveedor, para pintarlo en la pantalla. */
export interface EstadoProveedor {
  proveedor: ProveedorCalendario;
  nombre: string;
  conectado: boolean;
  cuenta: string | null;
  ultimaSincronizacion: string | null;
}
