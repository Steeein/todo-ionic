import { Injectable, inject } from '@angular/core';
import { BehaviorSubject, Observable } from 'rxjs';

import { BodegaService } from '../core/bodega.service';
import { generarIcs, leerIcs } from '../core/ics';
import { RegistroService } from '../core/registro.service';
import { RendimientoService } from '../core/rendimiento.service';
import {
  CodigoCalendario,
  CredencialCalendario,
  EstadoProveedor,
  EventoExterno,
  ProveedorCalendario,
  ResultadoExportacionCalendario,
  ResultadoImportacionCalendario,
} from '../models/calendario.model';
import { Evento } from '../models/evento.model';
import { ApiService, RespuestaApi } from './api.service';

/** Resultado del transporte, antes de convertirlo al modelo local. */
export interface LecturaExterna {
  ok: boolean;
  codigo: CodigoCalendario;
  mensaje: string;
  eventos: EventoExterno[];
  descartados: number;
}

/** Nombres legibles de cada proveedor, para la interfaz. */
export const NOMBRES_PROVEEDOR: Record<ProveedorCalendario, string> = {
  google: 'Google Calendar',
  outlook: 'Outlook Calendar',
  ics: 'Archivo .ics',
};

/**
 * Integración con calendarios externos.
 *
 * ## La estructura: un adaptador por proveedor
 *
 * Google Calendar API v3 y Microsoft Graph v1.0 describen el mismo concepto de
 * formas distintas. Google llama `summary` al título y entrega las fechas como
 * `start.dateTime` o `start.date` según el evento dure todo el día; Microsoft
 * lo llama `subject`, siempre manda `start.dateTime` y marca aparte
 * `isAllDay`. Si esas diferencias se filtraran al resto de la aplicación,
 * cada pantalla tendría que preguntarse de dónde vino cada evento.
 *
 * Por eso el servicio está partido en dos capas:
 *
 *  - **Traductores** (`desdeGoogle`, `aGoogle`, `desdeOutlook`, `aOutlook`):
 *    funciones puras que convierten entre el formato del proveedor y
 *    `EventoExterno`, el formato neutro de la aplicación. Son puras a
 *    propósito: se prueban con un objeto literal, sin red y sin credenciales,
 *    que es donde de verdad se esconden los errores de integración.
 *  - **Transporte** (`listarExternos`, `crearExterno`): el GET que sincroniza
 *    y el POST que agrega, ambos a través de `ApiService`, de modo que
 *    heredan el bloqueo de orígenes sin cifrar, el tiempo máximo, los
 *    reintentos, la caché de lecturas y la medición.
 *
 * Es el patrón "Adapter". Añadir Apple Calendar por CalDAV sería escribir un
 * traductor más; ni la sincronización ni la interfaz cambiarían.
 *
 * ## Credenciales
 *
 * El token OAuth 2.0 se guarda en la bodega cifrada del usuario, igual que sus
 * eventos, y viaja siempre por cabecera `Authorization`, nunca en la URL: la
 * cadena de consulta queda en los registros de los servidores intermedios. El
 * registro de la aplicación tampoco lo escribe.
 *
 * ## Qué pasa sin credenciales
 *
 * Nada se rompe. El proveedor `ics` implementa la misma importación y la misma
 * exportación sobre un archivo estándar RFC 5545, que es justamente lo que
 * Google y Outlook exportan. Eso deja el flujo completo utilizable y
 * comprobable sin cuentas de por medio, y es también el camino que usa la
 * suite automatizada.
 */
@Injectable({ providedIn: 'root' })
export class CalendarioService {
  static readonly ESPACIO = 'calendarios';

  /** Punto de entrada de Google Calendar API v3. */
  static readonly BASE_GOOGLE = 'https://www.googleapis.com/calendar/v3';
  /** Punto de entrada de Microsoft Graph v1.0. */
  static readonly BASE_GRAPH = 'https://graph.microsoft.com/v1.0';

  /** Vigencia de la caché de lecturas: un minuto. */
  static readonly CACHE_MS = 60_000;

  private readonly api = inject(ApiService);
  private readonly bodega = inject(BodegaService);
  private readonly registro = inject(RegistroService);
  private readonly rendimiento = inject(RendimientoService);

  private readonly _credenciales = new BehaviorSubject<CredencialCalendario[]>([]);
  readonly credenciales$: Observable<CredencialCalendario[]> = this._credenciales.asObservable();

  private ultimaSincronizacion = new Map<ProveedorCalendario, string>();

  constructor() {
    this.rendimiento.definirUmbral('calendario:listar', 10_000);
    this.rendimiento.definirUmbral('calendario:crear', 10_000);
  }

  // --- Credenciales -------------------------------------------------------

  /** Lee del dispositivo las credenciales guardadas del usuario actual. */
  async cargarCredenciales(): Promise<CredencialCalendario[]> {
    const guardadas = await this.bodega.leerLista<CredencialCalendario>(
      CalendarioService.ESPACIO,
      (crudo) => this.normalizarCredencial(crudo),
    );
    this._credenciales.next(guardadas);
    return guardadas;
  }

  /** Guarda o reemplaza la credencial de un proveedor. */
  async conectar(credencial: CredencialCalendario): Promise<boolean> {
    const limpias = this._credenciales.value.filter(
      (item) => item.proveedor !== credencial.proveedor,
    );
    const nuevas = [...limpias, credencial];
    const ok = await this.bodega.escribir(CalendarioService.ESPACIO, nuevas);
    if (ok) {
      this._credenciales.next(nuevas);
      // El token no se escribe en el registro, sólo la cuenta.
      this.registro.info('Calendario', 'Proveedor conectado', {
        proveedor: credencial.proveedor,
        cuenta: credencial.cuenta,
      });
    }
    return ok;
  }

  /** Olvida la credencial de un proveedor. */
  async desconectar(proveedor: ProveedorCalendario): Promise<void> {
    const nuevas = this._credenciales.value.filter((item) => item.proveedor !== proveedor);
    await this.bodega.escribir(CalendarioService.ESPACIO, nuevas);
    this._credenciales.next(nuevas);
    this.ultimaSincronizacion.delete(proveedor);
    this.registro.info('Calendario', 'Proveedor desconectado', { proveedor });
  }

  /**
   * Vacía las credenciales de la memoria sin borrarlas del dispositivo.
   *
   * Se llama al cerrar sesión. Es distinto de `desconectar()`: aquí el token
   * sigue guardado y cifrado, de modo que al volver a entrar la cuenta sigue
   * conectada; lo que se evita es que el token de un usuario quede en memoria
   * mientras otro usa el mismo teléfono.
   */
  olvidar(): void {
    this._credenciales.next([]);
    this.ultimaSincronizacion.clear();
  }

  /** Credencial vigente de un proveedor, o `null` si falta o venció. */
  credencial(proveedor: ProveedorCalendario): CredencialCalendario | null {
    const encontrada = this._credenciales.value.find((item) => item.proveedor === proveedor);
    if (!encontrada) {
      return null;
    }
    if (encontrada.expiraEn && Date.parse(encontrada.expiraEn) <= Date.now()) {
      return null;
    }
    return encontrada;
  }

  /** `true` si la credencial existe pero ya venció. */
  credencialVencida(proveedor: ProveedorCalendario): boolean {
    const encontrada = this._credenciales.value.find((item) => item.proveedor === proveedor);
    return !!encontrada?.expiraEn && Date.parse(encontrada.expiraEn) <= Date.now();
  }

  /** Estado de los tres proveedores, tal como lo pinta la pantalla. */
  estadoProveedores(): EstadoProveedor[] {
    const proveedores: ProveedorCalendario[] = ['google', 'outlook', 'ics'];
    return proveedores.map((proveedor) => {
      const credencial = this._credenciales.value.find((item) => item.proveedor === proveedor);
      return {
        proveedor,
        nombre: NOMBRES_PROVEEDOR[proveedor],
        // El archivo .ics no necesita cuenta: siempre está disponible.
        conectado: proveedor === 'ics' ? true : !!this.credencial(proveedor),
        cuenta: credencial?.cuenta ?? null,
        ultimaSincronizacion: this.ultimaSincronizacion.get(proveedor) ?? null,
      };
    });
  }

  // --- Transporte: GET para sincronizar -----------------------------------

  /**
   * Trae los eventos del calendario externo en una ventana de fechas.
   *
   * La ventana no es un adorno: sin ella, Google devuelve el historial
   * completo del calendario, que en una cuenta con años de uso son miles de
   * eventos. Por omisión se piden 30 días hacia atrás y 180 hacia adelante,
   * que es lo que la aplicación puede mostrar con sentido.
   */
  async listarExternos(
    proveedor: ProveedorCalendario,
    desde: Date = this.diasDesdeHoy(-30),
    hasta: Date = this.diasDesdeHoy(180),
  ): Promise<LecturaExterna> {
    return this.rendimiento.medir('calendario:listar', async () => {
      if (proveedor === 'ics') {
        return this.fallo('formato-invalido', 'Para un archivo .ics usa la importación de archivo.');
      }

      const credencial = this.credencial(proveedor);
      if (!credencial) {
        return this.credencialVencida(proveedor)
          ? this.fallo('credencial-vencida', `La sesión de ${NOMBRES_PROVEEDOR[proveedor]} venció. Vuelve a conectarla.`)
          : this.fallo('sin-credencial', `No hay una cuenta de ${NOMBRES_PROVEEDOR[proveedor]} conectada.`);
      }

      const url =
        proveedor === 'google'
          ? this.urlListadoGoogle(credencial, desde, hasta)
          : this.urlListadoOutlook(desde, hasta);

      const respuesta = await this.api.peticion<unknown>('GET', url, undefined, {
        cabeceras: this.cabeceras(credencial, proveedor),
        cacheMs: CalendarioService.CACHE_MS,
        etiqueta: 'calendario:listar',
      });

      if (!respuesta.ok) {
        return this.fallo(this.traducirCodigo(respuesta), respuesta.mensaje);
      }

      const crudos = this.extraerLista(respuesta.datos);
      const eventos: EventoExterno[] = [];
      let descartados = 0;

      for (const crudo of crudos) {
        const convertido =
          proveedor === 'google' ? this.desdeGoogle(crudo) : this.desdeOutlook(crudo);
        if (convertido) {
          eventos.push(convertido);
        } else {
          descartados++;
        }
      }

      if (descartados) {
        this.registro.aviso('Calendario', 'Se descartaron eventos mal formados', {
          proveedor,
          descartados,
        });
      }

      this.ultimaSincronizacion.set(proveedor, new Date().toISOString());
      return {
        ok: true,
        codigo: 'ok' as const,
        mensaje: `Se leyeron ${eventos.length} evento(s) de ${NOMBRES_PROVEEDOR[proveedor]}.`,
        eventos,
        descartados,
      };
    });
  }

  // --- Transporte: POST para agregar --------------------------------------

  /** Crea un evento en el calendario externo y devuelve el identificador asignado. */
  async crearExterno(
    proveedor: ProveedorCalendario,
    evento: EventoExterno,
  ): Promise<{ ok: boolean; codigo: CodigoCalendario; mensaje: string; id: string | null }> {
    return this.rendimiento.medir('calendario:crear', async () => {
      if (proveedor === 'ics') {
        return {
          ok: false,
          codigo: 'formato-invalido' as CodigoCalendario,
          mensaje: 'Un archivo .ics se genera y se descarga, no se envía.',
          id: null,
        };
      }

      const credencial = this.credencial(proveedor);
      if (!credencial) {
        return {
          ok: false,
          codigo: (this.credencialVencida(proveedor)
            ? 'credencial-vencida'
            : 'sin-credencial') as CodigoCalendario,
          mensaje: `No hay una cuenta de ${NOMBRES_PROVEEDOR[proveedor]} conectada.`,
          id: null,
        };
      }

      const url =
        proveedor === 'google'
          ? `${CalendarioService.BASE_GOOGLE}/calendars/${encodeURIComponent(credencial.calendario || 'primary')}/events`
          : `${CalendarioService.BASE_GRAPH}/me/events`;

      const cuerpo = proveedor === 'google' ? this.aGoogle(evento) : this.aOutlook(evento);

      const respuesta = await this.api.peticion<Record<string, unknown>>('POST', url, cuerpo, {
        cabeceras: this.cabeceras(credencial, proveedor),
        etiqueta: 'calendario:crear',
      });

      if (!respuesta.ok) {
        return {
          ok: false,
          codigo: this.traducirCodigo(respuesta),
          mensaje: respuesta.mensaje,
          id: null,
        };
      }

      // Al crear, el proveedor puede cambiar la respuesta: lo que importa es
      // el identificador, porque es lo que evita duplicar el evento la próxima
      // vez que se sincronice.
      const id = respuesta.datos && typeof respuesta.datos['id'] === 'string'
        ? (respuesta.datos['id'] as string)
        : null;

      this.registro.info('Calendario', 'Evento creado en el calendario externo', {
        proveedor,
        conId: !!id,
      });

      return { ok: true, codigo: 'ok' as CodigoCalendario, mensaje: 'Evento exportado.', id };
    });
  }

  // --- Traductores: Google ------------------------------------------------

  /**
   * Google → formato neutro.
   *
   * El detalle que más se equivoca: un evento de todo el día llega como
   * `start.date` (`"2026-03-15"`) en lugar de `start.dateTime`. Si se
   * interpreta con `new Date("2026-03-15")`, JavaScript lo lee como medianoche
   * **UTC**, y en Chile el evento aparece el día anterior. Por eso la fecha
   * suelta se construye por componentes y se marca `todoElDia`.
   */
  desdeGoogle(crudo: unknown): EventoExterno | null {
    if (!crudo || typeof crudo !== 'object') {
      return null;
    }
    const datos = crudo as Record<string, unknown>;

    // Google marca los borrados con status "cancelled" y sin contenido.
    if (datos['status'] === 'cancelled') {
      return null;
    }

    const titulo = typeof datos['summary'] === 'string' ? datos['summary'].trim() : '';
    if (!titulo) {
      return null;
    }

    const inicio = this.momentoGoogle(datos['start']);
    if (!inicio) {
      return null;
    }
    const fin = this.momentoGoogle(datos['end']) ?? {
      iso: new Date(Date.parse(inicio.iso) + 3_600_000).toISOString(),
      todoElDia: inicio.todoElDia,
    };

    const lugarCrudo = datos['location'];

    return {
      id: typeof datos['id'] === 'string' ? datos['id'] : null,
      titulo,
      descripcion: typeof datos['description'] === 'string' ? datos['description'] : '',
      inicio: inicio.iso,
      fin: fin.iso,
      todoElDia: inicio.todoElDia,
      lugar: typeof lugarCrudo === 'string' ? lugarCrudo : '',
      asistentes: this.correosGoogle(datos['attendees']),
      actualizadoEn: typeof datos['updated'] === 'string' ? datos['updated'] : null,
    };
  }

  /** Formato neutro → Google. */
  aGoogle(evento: EventoExterno): Record<string, unknown> {
    const cuerpo: Record<string, unknown> = {
      summary: evento.titulo,
      description: evento.descripcion,
      location: evento.lugar,
      start: evento.todoElDia
        ? { date: this.soloFecha(evento.inicio) }
        : { dateTime: new Date(evento.inicio).toISOString(), timeZone: 'UTC' },
      end: evento.todoElDia
        ? { date: this.soloFecha(evento.fin) }
        : { dateTime: new Date(evento.fin).toISOString(), timeZone: 'UTC' },
    };

    if (evento.asistentes.length) {
      cuerpo['attendees'] = evento.asistentes.map((correo) => ({ email: correo }));
    }
    return cuerpo;
  }

  // --- Traductores: Outlook (Microsoft Graph) -----------------------------

  /**
   * Outlook → formato neutro.
   *
   * Graph entrega `start.dateTime` **sin zona** y la zona aparte, en
   * `start.timeZone`. Cuando esa zona es UTC —que es lo que se pide en la
   * cabecera `Prefer`— basta con añadir la `Z` que la cadena no trae; sin
   * ella, el navegador la interpreta como hora local y el evento se desplaza
   * tantas horas como tenga de desfase la zona del dispositivo.
   */
  desdeOutlook(crudo: unknown): EventoExterno | null {
    if (!crudo || typeof crudo !== 'object') {
      return null;
    }
    const datos = crudo as Record<string, unknown>;

    const titulo = typeof datos['subject'] === 'string' ? datos['subject'].trim() : '';
    if (!titulo) {
      return null;
    }

    const inicio = this.momentoOutlook(datos['start']);
    if (!inicio) {
      return null;
    }
    const fin =
      this.momentoOutlook(datos['end']) ??
      new Date(Date.parse(inicio) + 3_600_000).toISOString();

    return {
      id: typeof datos['id'] === 'string' ? datos['id'] : null,
      titulo,
      descripcion: this.cuerpoOutlook(datos),
      inicio,
      fin,
      todoElDia: datos['isAllDay'] === true,
      lugar: this.lugarOutlook(datos['location']),
      asistentes: this.correosOutlook(datos['attendees']),
      actualizadoEn:
        typeof datos['lastModifiedDateTime'] === 'string' ? datos['lastModifiedDateTime'] : null,
    };
  }

  /** Formato neutro → Outlook. */
  aOutlook(evento: EventoExterno): Record<string, unknown> {
    const cuerpo: Record<string, unknown> = {
      subject: evento.titulo,
      body: { contentType: 'text', content: evento.descripcion },
      start: { dateTime: new Date(evento.inicio).toISOString(), timeZone: 'UTC' },
      end: { dateTime: new Date(evento.fin).toISOString(), timeZone: 'UTC' },
      isAllDay: evento.todoElDia,
    };

    if (evento.lugar) {
      cuerpo['location'] = { displayName: evento.lugar };
    }
    if (evento.asistentes.length) {
      cuerpo['attendees'] = evento.asistentes.map((correo) => ({
        emailAddress: { address: correo },
        type: 'required',
      }));
    }
    return cuerpo;
  }

  // --- Archivo .ics -------------------------------------------------------

  /** Genera el contenido de un archivo `.ics` con los eventos indicados. */
  exportarIcs(eventos: Evento[]): string {
    return generarIcs(eventos.map((evento) => this.aEventoExterno(evento)));
  }

  /** Lee un archivo `.ics` y devuelve los eventos que contiene. */
  importarIcs(contenido: string): LecturaExterna {
    try {
      const eventos = leerIcs(contenido);
      if (!eventos.length) {
        return this.fallo('formato-invalido', 'El archivo no contiene eventos reconocibles.');
      }
      this.ultimaSincronizacion.set('ics', new Date().toISOString());
      return {
        ok: true,
        codigo: 'ok',
        mensaje: `Se leyeron ${eventos.length} evento(s) del archivo.`,
        eventos,
        descartados: 0,
      };
    } catch (error) {
      this.registro.error('Calendario', 'No se pudo leer el archivo .ics', {
        detalle: error instanceof Error ? error.message : String(error),
      });
      return this.fallo('formato-invalido', 'El archivo no es un calendario válido.');
    }
  }

  // --- Conversión con el modelo local -------------------------------------

  /** Evento de la aplicación → formato neutro, listo para exportar. */
  aEventoExterno(evento: Evento): EventoExterno {
    const lugar = evento.lugar
      ? [evento.lugar.nombre, evento.lugar.direccion].filter((parte) => !!parte).join(', ')
      : '';

    return {
      id: evento.idExterno,
      titulo: evento.titulo,
      descripcion: evento.descripcion,
      inicio: evento.inicio,
      fin: evento.fin,
      todoElDia: evento.todoElDia,
      lugar,
      asistentes: evento.asistentes,
      actualizadoEn: evento.actualizadoEn,
    };
  }

  // --- Resultados listos para la interfaz ---------------------------------

  resultadoImportacion(
    proveedor: ProveedorCalendario,
    lectura: LecturaExterna,
    importados: number,
    omitidos: number,
  ): ResultadoImportacionCalendario {
    return {
      ok: lectura.ok,
      codigo: lectura.codigo,
      mensaje: lectura.ok
        ? omitidos
          ? `Se importaron ${importados} evento(s); ${omitidos} ya estaban en la agenda.`
          : `Se importaron ${importados} evento(s) desde ${NOMBRES_PROVEEDOR[proveedor]}.`
        : lectura.mensaje,
      proveedor,
      importados,
      omitidos,
      descartados: lectura.descartados,
    };
  }

  resultadoExportacion(
    proveedor: ProveedorCalendario,
    enviados: number,
    fallidos: number,
    codigo: CodigoCalendario = 'ok',
    mensaje?: string,
  ): ResultadoExportacionCalendario {
    return {
      ok: fallidos === 0 && codigo === 'ok',
      codigo,
      mensaje:
        mensaje ??
        (fallidos
          ? `Se enviaron ${enviados} evento(s); ${fallidos} quedaron pendientes.`
          : `Se enviaron ${enviados} evento(s) a ${NOMBRES_PROVEEDOR[proveedor]}.`),
      proveedor,
      enviados,
      fallidos,
    };
  }

  // --- Internos -----------------------------------------------------------

  private urlListadoGoogle(credencial: CredencialCalendario, desde: Date, hasta: Date): string {
    const calendario = encodeURIComponent(credencial.calendario || 'primary');
    const parametros = new URLSearchParams({
      timeMin: desde.toISOString(),
      timeMax: hasta.toISOString(),
      // `singleEvents` expande las series repetidas en ocurrencias concretas;
      // sin él, una reunión semanal llega como un solo evento con reglas de
      // repetición que la aplicación tendría que interpretar.
      singleEvents: 'true',
      orderBy: 'startTime',
      maxResults: '100',
    });
    return `${CalendarioService.BASE_GOOGLE}/calendars/${calendario}/events?${parametros.toString()}`;
  }

  private urlListadoOutlook(desde: Date, hasta: Date): string {
    const parametros = new URLSearchParams({
      startDateTime: desde.toISOString(),
      endDateTime: hasta.toISOString(),
      $top: '100',
      $orderby: 'start/dateTime',
    });
    return `${CalendarioService.BASE_GRAPH}/me/calendarview?${parametros.toString()}`;
  }

  private cabeceras(
    credencial: CredencialCalendario,
    proveedor: ProveedorCalendario,
  ): Record<string, string> {
    const cabeceras: Record<string, string> = {
      Authorization: `Bearer ${credencial.token}`,
    };
    if (proveedor === 'outlook') {
      // Pide a Graph que devuelva las horas en UTC en lugar de la zona del
      // buzón, que es distinta en cada cuenta.
      cabeceras['Prefer'] = 'outlook.timezone="UTC"';
    }
    return cabeceras;
  }

  /** Google devuelve `{items: []}` y Graph `{value: []}`. */
  private extraerLista(datos: unknown): unknown[] {
    if (!datos || typeof datos !== 'object') {
      return [];
    }
    const cuerpo = datos as Record<string, unknown>;
    if (Array.isArray(cuerpo['items'])) {
      return cuerpo['items'];
    }
    if (Array.isArray(cuerpo['value'])) {
      return cuerpo['value'];
    }
    return [];
  }

  private momentoGoogle(valor: unknown): { iso: string; todoElDia: boolean } | null {
    if (!valor || typeof valor !== 'object') {
      return null;
    }
    const momento = valor as Record<string, unknown>;

    if (typeof momento['dateTime'] === 'string') {
      const instante = Date.parse(momento['dateTime']);
      return Number.isFinite(instante)
        ? { iso: new Date(instante).toISOString(), todoElDia: false }
        : null;
    }

    if (typeof momento['date'] === 'string') {
      const partes = /^(\d{4})-(\d{2})-(\d{2})$/.exec(momento['date']);
      if (!partes) {
        return null;
      }
      const [, anio, mes, dia] = partes;
      // Por componentes y en hora local: evita el salto de un día.
      return { iso: new Date(+anio, +mes - 1, +dia).toISOString(), todoElDia: true };
    }

    return null;
  }

  private momentoOutlook(valor: unknown): string | null {
    if (!valor || typeof valor !== 'object') {
      return null;
    }
    const momento = valor as Record<string, unknown>;
    const texto = momento['dateTime'];
    if (typeof texto !== 'string') {
      return null;
    }

    const zona = typeof momento['timeZone'] === 'string' ? momento['timeZone'] : 'UTC';
    // Graph manda "2026-03-15T19:00:00.0000000" sin indicador de zona.
    const normalizado = /[zZ]|[+-]\d{2}:\d{2}$/.test(texto)
      ? texto
      : zona.toUpperCase() === 'UTC'
        ? `${texto}Z`
        : texto;

    const instante = Date.parse(normalizado);
    return Number.isFinite(instante) ? new Date(instante).toISOString() : null;
  }

  private cuerpoOutlook(datos: Record<string, unknown>): string {
    const cuerpo = datos['body'];
    if (cuerpo && typeof cuerpo === 'object') {
      const contenido = (cuerpo as Record<string, unknown>)['content'];
      if (typeof contenido === 'string') {
        // Graph puede devolver HTML; para una ficha basta el texto.
        return contenido.replace(/<[^>]*>/g, '').trim();
      }
    }
    return typeof datos['bodyPreview'] === 'string' ? datos['bodyPreview'] : '';
  }

  private lugarOutlook(valor: unknown): string {
    if (!valor || typeof valor !== 'object') {
      return '';
    }
    const lugar = (valor as Record<string, unknown>)['displayName'];
    return typeof lugar === 'string' ? lugar : '';
  }

  private correosGoogle(valor: unknown): string[] {
    if (!Array.isArray(valor)) {
      return [];
    }
    return valor
      .map((item) =>
        item && typeof item === 'object' ? (item as Record<string, unknown>)['email'] : null,
      )
      .filter((correo): correo is string => typeof correo === 'string' && correo.includes('@'));
  }

  private correosOutlook(valor: unknown): string[] {
    if (!Array.isArray(valor)) {
      return [];
    }
    return valor
      .map((item) => {
        if (!item || typeof item !== 'object') {
          return null;
        }
        const correoCrudo = (item as Record<string, unknown>)['emailAddress'];
        if (!correoCrudo || typeof correoCrudo !== 'object') {
          return null;
        }
        const direccion = (correoCrudo as Record<string, unknown>)['address'];
        return typeof direccion === 'string' ? direccion : null;
      })
      .filter((correo): correo is string => !!correo && correo.includes('@'));
  }

  private soloFecha(iso: string): string {
    const fecha = new Date(iso);
    const mes = String(fecha.getMonth() + 1).padStart(2, '0');
    const dia = String(fecha.getDate()).padStart(2, '0');
    return `${fecha.getFullYear()}-${mes}-${dia}`;
  }

  private diasDesdeHoy(dias: number): Date {
    return new Date(Date.now() + dias * 86_400_000);
  }

  private traducirCodigo(respuesta: RespuestaApi<unknown>): CodigoCalendario {
    switch (respuesta.codigo) {
      case 'sin-conexion':
      case 'tiempo-agotado':
        return 'sin-conexion';
      case 'no-autorizado':
        return 'credencial-vencida';
      case 'respuesta-invalida':
        return 'formato-invalido';
      case 'no-encontrado':
        return 'rechazado';
      default:
        return 'error';
    }
  }

  private fallo(codigo: CodigoCalendario, mensaje: string): LecturaExterna {
    return { ok: false, codigo, mensaje, eventos: [], descartados: 0 };
  }

  private normalizarCredencial(crudo: unknown): CredencialCalendario | null {
    if (!crudo || typeof crudo !== 'object') {
      return null;
    }
    const datos = crudo as Record<string, unknown>;
    const proveedor = datos['proveedor'];
    const token = datos['token'];

    if (proveedor !== 'google' && proveedor !== 'outlook') {
      return null;
    }
    if (typeof token !== 'string' || !token) {
      return null;
    }

    return {
      proveedor,
      token,
      expiraEn: typeof datos['expiraEn'] === 'string' ? datos['expiraEn'] : null,
      calendario:
        typeof datos['calendario'] === 'string' && datos['calendario']
          ? datos['calendario']
          : proveedor === 'google'
            ? 'primary'
            : 'calendar',
      cuenta: typeof datos['cuenta'] === 'string' ? datos['cuenta'] : '',
    };
  }
}
