import { HttpClient, HttpErrorResponse } from '@angular/common/http';
import { Injectable, inject } from '@angular/core';
import { firstValueFrom, timer } from 'rxjs';
import { retry, timeout } from 'rxjs/operators';

import { RegistroService } from '../core/registro.service';
import { RendimientoService } from '../core/rendimiento.service';
import { environment } from '../../environments/environment';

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

  private async pedir<T>(
    metodo: 'GET' | 'POST' | 'PUT' | 'DELETE',
    ruta: string,
    cuerpo?: unknown,
  ): Promise<RespuestaApi<T>> {
    const inicio = Date.now();

    if (!this.origenEsSeguro()) {
      this.registro.error('Api', 'Se bloqueó una petición a un origen sin cifrar', { ruta });
      return {
        ok: false,
        codigo: 'origen-inseguro',
        mensaje: 'La configuración apunta a un servidor sin HTTPS; la petición fue bloqueada.',
        datos: null,
        duracionMs: 0,
      };
    }

    const url = `${this.base}${ruta}`;
    this.registro.debug('Api', `${metodo} ${ruta}`);

    try {
      const datos = await firstValueFrom(
        this.http
          .request<T>(metodo, url, {
            body: cuerpo,
            headers: { 'Content-Type': 'application/json' },
          })
          .pipe(
            timeout(environment.api.tiempoMaximoMs),
            retry({
              count: environment.api.reintentos,
              delay: (error, intento) => {
                if (!this.valeLaPenaReintentar(error)) {
                  throw error;
                }
                const espera = 400 * 2 ** (intento - 1);
                this.registro.aviso('Api', `Reintento ${intento} de ${metodo} ${ruta}`, { espera });
                return timer(espera);
              },
            }),
          ),
      );

      const duracionMs = Date.now() - inicio;
      this.rendimiento.anotar('api:peticion', duracionMs);
      this.registro.info('Api', `${metodo} ${ruta} respondió en ${duracionMs} ms`);

      return { ok: true, codigo: 'ok', mensaje: 'Operación completada.', datos, duracionMs };
    } catch (error) {
      const duracionMs = Date.now() - inicio;
      this.rendimiento.anotar('api:peticion', duracionMs);
      return { ...this.traducirError(error, ruta), datos: null, duracionMs };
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
