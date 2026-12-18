import { HttpClient, HttpErrorResponse } from '@angular/common/http';
import { Injectable, inject } from '@angular/core';
import { firstValueFrom, timer } from 'rxjs';
import { retry, timeout } from 'rxjs/operators';

import { CacheService } from '../core/cache.service';
import { RegistroService } from '../core/registro.service';
import { RendimientoService } from '../core/rendimiento.service';
import { environment } from '../../environments/environment';

/**
 * Envoltorio interno para sacar una respuesta fallida de la caché.
 *
 * `CacheService.obtener()` guarda lo que la función devuelve, así que la única
 * forma de decirle "esto no lo guardes" es lanzar. Se lanza entonces este
 * objeto, que transporta la respuesta ya traducida, y quien llama la recupera
 * intacta: el error nunca sale de `ApiService`.
 */
class RespuestaFallida extends Error {
  constructor(readonly respuesta: RespuestaApi<unknown>) {
    super(respuesta.mensaje);
    this.name = 'RespuestaFallida';
  }
}

/** Forma de una tarea en la API remota (JSONPlaceholder). */
export interface TareaRemota {
  id?: number | string;
  userId?: number;
  title: string;
  completed: boolean;
}

export type CodigoApi =
  | 'ok'
  | 'sin-conexion'
  | 'tiempo-agotado'
  | 'no-encontrado'
  | 'no-autorizado'
  | 'error-servidor'
  | 'origen-inseguro'
  | 'respuesta-invalida';

export interface RespuestaApi<T> {
  ok: boolean;
  codigo: CodigoApi;
  mensaje: string;
  datos: T | null;
  duracionMs: number;
}

/**
 * Ajustes de una petición a un servicio externo distinto del configurado en
 * `environment` (Google Calendar, Microsoft Graph, la API de lugares).
 *
 * Se añadieron en la evaluación de cierre. Antes, `ApiService` sólo sabía
 * hablar con una URL base fija; al aparecer tres servicios externos más, la
 * alternativa era que cada uno trajera su propio cliente HTTP, y con él su
 * propia versión —casi siempre peor— del tiempo máximo, los reintentos, el
 * bloqueo de orígenes sin cifrar y la medición. Abrir aquí un método público
 * mantiene todo eso en un solo lugar.
 */
export interface OpcionesPeticion {
  /** Cabeceras adicionales. Aquí viaja el `Authorization` de OAuth. */
  cabeceras?: Record<string, string>;
  tiempoMaximoMs?: number;
  reintentos?: number;
  /**
   * Vigencia de la caché para peticiones GET, en milisegundos. `0` la
   * desactiva, que es lo correcto para cualquier método que escriba.
   */
  cacheMs?: number;
  /** Nombre con el que se anota la medición de rendimiento. */
  etiqueta?: string;
}

/**
 * Cliente HTTP de la aplicación.
 *
 * Igual que `CamaraService` encapsula el plugin de la cámara, este servicio
 * encapsula `HttpClient`: las páginas y el servicio de sincronización nunca
 * ven una excepción HTTP, sino un `RespuestaApi` con un código que pueden
 * tratar. Eso vuelve la capa de red comprobable sin servidor, porque basta con
 * sustituir `HttpClient` por un doble de prueba.
 *
 * Qué hace de más respecto de una llamada directa:
 *
 *  - **Rechaza orígenes que no sean HTTPS.** Una URL `http://` se corta antes
 *    de abrir el socket. Esto cierra el escenario clásico de intercepción en
 *    una red Wi-Fi compartida.
 *  - **Tiempo máximo explícito.** Sin él, una red que acepta la conexión pero
 *    no responde deja la interfaz esperando para siempre; es justamente el
 *    caso que se reproduce en el emulador con el perfil de red GPRS.
 *  - **Reintentos con espera creciente.** Dos reintentos separados por 400 ms
 *    y 800 ms. Sólo se reintenta lo que tiene sentido reintentar: un error de
 *    red o un 5xx. Un 404 o un 401 no mejoran por repetirlos.
 *  - **Medición de cada llamada**, que alimenta los umbrales de rendimiento.
 */
@Injectable({ providedIn: 'root' })
export class ApiService {
  private readonly http = inject(HttpClient);
  private readonly registro = inject(RegistroService);
  private readonly rendimiento = inject(RendimientoService);
  private readonly cache = inject(CacheService);

  private readonly base = environment.api.url;

  constructor() {
    this.rendimiento.definirUmbral('api:peticion', environment.api.tiempoMaximoMs);
  }

  /** `true` si la URL configurada viaja cifrada (o es un servidor local de pruebas). */
  origenEsSeguro(url: string = this.base): boolean {
    const normalizada = (url ?? '').toLowerCase();
    return (
      normalizada.startsWith('https://') ||
      normalizada.startsWith('http://localhost') ||
      normalizada.startsWith('http://127.0.0.1')
    );
  }

  /** Descarga tareas de la API para completar la lista local. */
  async listarRemotas(limite = environment.api.limiteImportacion): Promise<RespuestaApi<TareaRemota[]>> {
    const respuesta = await this.pedir<unknown>('GET', `/todos?_limit=${limite}`);
    if (!respuesta.ok) {
      return { ...respuesta, datos: null };
    }

    if (!Array.isArray(respuesta.datos)) {
      this.registro.error('Api', 'La respuesta de /todos no es una lista');
      return {
        ok: false,
        codigo: 'respuesta-invalida',
        mensaje: 'El servicio devolvió un formato inesperado.',
        datos: null,
        duracionMs: respuesta.duracionMs,
      };
    }

    const validas = respuesta.datos.filter((item): item is TareaRemota => this.esTareaRemota(item));
    if (validas.length !== respuesta.datos.length) {
      this.registro.aviso('Api', 'Se descartaron registros remotos mal formados', {
        recibidos: respuesta.datos.length,
        validos: validas.length,
      });
    }

    return { ...respuesta, datos: validas };
  }

  /** Envía una tarea nueva al servicio remoto. */
  async crearRemota(tarea: TareaRemota): Promise<RespuestaApi<TareaRemota>> {
    return this.pedir<TareaRemota>('POST', '/todos', tarea);
  }

  /** Actualiza en el servicio remoto una tarea ya sincronizada. */
  async actualizarRemota(idRemoto: string, tarea: TareaRemota): Promise<RespuestaApi<TareaRemota>> {
    return this.pedir<TareaRemota>('PUT', `/todos/${encodeURIComponent(idRemoto)}`, tarea);
  }

  /** Borra en el servicio remoto una tarea ya sincronizada. */
  async eliminarRemota(idRemoto: string): Promise<RespuestaApi<unknown>> {
    return this.pedir<unknown>('DELETE', `/todos/${encodeURIComponent(idRemoto)}`);
  }

  /**
   * Petición a una URL absoluta de cualquier servicio externo.
   *
   * Es el mismo motor que usan las tareas, expuesto para que los servicios de
   * calendario y de lugares no tengan que reimplementarlo. Todo lo que
   * protege la capa de red sigue aplicándose: se rechaza el origen sin cifrar,
   * hay tiempo máximo, hay reintentos sólo para los fallos transitorios y cada
   * llamada queda medida.
   *
   * Lo único que añade es la **caché de lecturas**: un GET con `cacheMs`
   * positivo se resuelve desde `CacheService` si ya se pidió hace poco, y las
   * peticiones idénticas que coincidan en el tiempo se fusionan en una sola.
   * Los métodos que escriben nunca se cachean, aunque quien llame lo pida.
   */
  async peticion<T>(
    metodo: 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE',
    url: string,
    cuerpo?: unknown,
    opciones: OpcionesPeticion = {},
  ): Promise<RespuestaApi<T>> {
    const cacheable = metodo === 'GET' && (opciones.cacheMs ?? 0) > 0;
    if (!cacheable) {
      return this.ejecutar<T>(metodo, url, cuerpo, opciones);
    }

    // La clave no incluye las cabeceras: el token de autorización cambia al
    // renovarse y partiría la caché sin que el recurso haya cambiado.
    return this.cache.obtener<RespuestaApi<T>>(
      `${metodo} ${url}`,
      async () => {
        const respuesta = await this.ejecutar<T>(metodo, url, cuerpo, opciones);
        if (!respuesta.ok) {
          // Un error no se guarda: lo contrario condenaría al usuario a
          // repetir el fallo durante toda la vigencia de la caché.
          throw new RespuestaFallida(respuesta);
        }
        return respuesta;
      },
      opciones.cacheMs,
    ).catch((error: unknown) => {
      if (error instanceof RespuestaFallida) {
        return error.respuesta as RespuestaApi<T>;
      }
      throw error;
    });
  }

  private async pedir<T>(
    metodo: 'GET' | 'POST' | 'PUT' | 'DELETE',
    ruta: string,
    cuerpo?: unknown,
  ): Promise<RespuestaApi<T>> {
    return this.ejecutar<T>(metodo, `${this.base}${ruta}`, cuerpo, { etiqueta: 'api:peticion' });
  }

  private async ejecutar<T>(
    metodo: 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE',
    url: string,
    cuerpo: unknown,
    opciones: OpcionesPeticion,
  ): Promise<RespuestaApi<T>> {
    const inicio = Date.now();
    const etiqueta = opciones.etiqueta ?? 'api:peticion';
    // Al registro va sólo el origen y la ruta, nunca la cadena de consulta:
    // ahí es donde algunos servicios aceptan claves de acceso.
    const destino = this.destinoLegible(url);

    if (!this.origenEsSeguro(url)) {
      this.registro.error('Api', 'Se bloqueó una petición a un origen sin cifrar', { destino });
      return {
        ok: false,
        codigo: 'origen-inseguro',
        mensaje: 'La configuración apunta a un servidor sin HTTPS; la petición fue bloqueada.',
        datos: null,
        duracionMs: 0,
      };
    }

    const tiempoMaximoMs = opciones.tiempoMaximoMs ?? environment.api.tiempoMaximoMs;
    const reintentos = opciones.reintentos ?? environment.api.reintentos;
    this.registro.debug('Api', `${metodo} ${destino}`);

    try {
      const datos = await firstValueFrom(
        this.http
          .request<T>(metodo, url, {
            body: cuerpo,
            headers: { 'Content-Type': 'application/json', ...(opciones.cabeceras ?? {}) },
          })
          .pipe(
            timeout(tiempoMaximoMs),
            retry({
              count: reintentos,
              delay: (error, intento) => {
                if (!this.valeLaPenaReintentar(error)) {
                  throw error;
                }
                const espera = 400 * 2 ** (intento - 1);
                this.registro.aviso('Api', `Reintento ${intento} de ${metodo} ${destino}`, {
                  espera,
                });
                return timer(espera);
              },
            }),
          ),
      );

      const duracionMs = Date.now() - inicio;
      this.rendimiento.anotar(etiqueta, duracionMs);
      this.registro.info('Api', `${metodo} ${destino} respondió en ${duracionMs} ms`);

      return { ok: true, codigo: 'ok', mensaje: 'Operación completada.', datos, duracionMs };
    } catch (error) {
      const duracionMs = Date.now() - inicio;
      this.rendimiento.anotar(etiqueta, duracionMs);
      return { ...this.traducirError(error, destino), datos: null, duracionMs };
    }
  }

  /** Origen y ruta de una URL, sin la cadena de consulta. */
  private destinoLegible(url: string): string {
    try {
      const partes = new URL(url);
      return `${partes.origin}${partes.pathname}`;
    } catch {
      return url.split('?')[0];
    }
  }

  /** Sólo se reintentan los fallos que pueden ser transitorios. */
  private valeLaPenaReintentar(error: unknown): boolean {
    if (error instanceof HttpErrorResponse) {
      return error.status === 0 || error.status >= 500;
    }
    // Un timeout de RxJS no es HttpErrorResponse y sí conviene reintentarlo.
    return true;
  }

  private traducirError(error: unknown, ruta: string): Omit<RespuestaApi<never>, 'datos' | 'duracionMs'> {
    if (error instanceof HttpErrorResponse) {
      if (error.status === 0) {
        this.registro.aviso('Api', `Sin conexión al pedir ${ruta}`);
        return {
          ok: false,
          codigo: 'sin-conexion',
          mensaje: 'No hay conexión con el servicio. Los cambios quedan guardados en el teléfono.',
        };
      }
      if (error.status === 404) {
        return { ok: false, codigo: 'no-encontrado', mensaje: 'El recurso no existe en el servidor.' };
      }
      if (error.status === 401 || error.status === 403) {
        this.registro.aviso('Api', `Acceso denegado en ${ruta}`, { estado: error.status });
        return { ok: false, codigo: 'no-autorizado', mensaje: 'El servicio rechazó la petición.' };
      }

      this.registro.error('Api', `Error ${error.status} en ${ruta}`);
      return {
        ok: false,
        codigo: 'error-servidor',
        mensaje: `El servicio respondió con error ${error.status}.`,
      };
    }

    const mensaje = error instanceof Error ? error.message : String(error ?? '');
    if (/timeout/i.test(mensaje)) {
      this.registro.aviso('Api', `Tiempo agotado en ${ruta}`);
      return {
        ok: false,
        codigo: 'tiempo-agotado',
        mensaje: 'El servicio tardó demasiado en responder.',
      };
    }

    this.registro.error('Api', `Fallo inesperado en ${ruta}`, { detalle: mensaje });
    return { ok: false, codigo: 'error-servidor', mensaje: 'No se pudo completar la operación.' };
  }

  private esTareaRemota(valor: unknown): boolean {
    if (!valor || typeof valor !== 'object') {
      return false;
    }
    const item = valor as Record<string, unknown>;
    return typeof item['title'] === 'string' && item['title'].trim().length > 0;
  }
}
