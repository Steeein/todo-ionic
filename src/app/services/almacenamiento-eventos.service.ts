import { Injectable, inject } from '@angular/core';

import { BodegaService } from '../core/bodega.service';
import {
  CoordenadasEvento,
  Evento,
  EstadoEvento,
  EstadoSincronizacionEvento,
  FotoEvento,
  LugarEvento,
  OrigenEvento,
  Recordatorio,
} from '../models/evento.model';

/**
 * Repositorio de eventos.
 *
 * Aplica el patrón "Repository": el resto de la aplicación pide y entrega
 * objetos `Evento` sin saber que por debajo hay cifrado AES-GCM, una clave por
 * usuario y un almacén que en Android es SharedPreferences, en iOS
 * UserDefaults y en el navegador localStorage. Cambiar ese almacén —por
 * ejemplo a SQLite con `@capacitor-community/sqlite` si la lista creciera
 * mucho— es cambiar este archivo y ninguno más.
 *
 * La parte interesante es `normalizar()`. Lo que hay guardado en un teléfono
 * no siempre es lo que el modelo de hoy espera: puede venir de una versión
 * anterior, de una escritura interrumpida o, en el peor caso, de alguien que
 * manipuló el archivo. Por eso ningún campo se da por bueno:
 *
 *  - las fechas se validan con `Date.parse` y, si no son interpretables, el
 *    registro se descarta: un evento sin instante válido no se puede ordenar
 *    ni recordar, y arrastrarlo rompería la lista entera;
 *  - `fin` se corrige si quedó antes que `inicio` (una duración negativa hace
 *    que Google Calendar rechace el evento completo al exportarlo);
 *  - los arreglos se filtran elemento a elemento, porque basta un `null` en
 *    `asistentes` para que la exportación falle con un error que no dice nada.
 *
 * Esta tolerancia es la que permitió que las tareas de la Unidad 2 siguieran
 * abriéndose tras los cambios de la Unidad 3, y aquí cumple la misma función.
 */
@Injectable({ providedIn: 'root' })
export class AlmacenamientoEventosService {
  /** Nombre del espacio dentro de la bodega cifrada. */
  static readonly ESPACIO = 'eventos';

  private readonly bodega = inject(BodegaService);

  /** Carga y descifra los eventos del usuario con la sesión abierta. */
  async cargar(): Promise<Evento[]> {
    return this.bodega.leerLista<Evento>(AlmacenamientoEventosService.ESPACIO, (crudo) =>
      this.normalizar(crudo),
    );
  }

  /** Cifra y guarda la lista completa. */
  async guardar(eventos: Evento[]): Promise<boolean> {
    return this.bodega.escribir(AlmacenamientoEventosService.ESPACIO, eventos);
  }

  /** Borra la bodega de eventos del usuario actual. */
  async limpiar(): Promise<void> {
    await this.bodega.borrar(AlmacenamientoEventosService.ESPACIO);
  }

  /** Contenido cifrado tal como quedó en el dispositivo (lo usa la auditoría). */
  async leerCrudo(): Promise<string | null> {
    return this.bodega.leerCrudo(AlmacenamientoEventosService.ESPACIO);
  }

  /**
   * Convierte un registro guardado en un `Evento` válido, o devuelve `null`
   * si no hay forma de recuperarlo.
   */
  normalizar(crudo: unknown): Evento | null {
    if (!crudo || typeof crudo !== 'object') {
      return null;
    }

    const datos = crudo as Record<string, unknown>;

    const titulo = typeof datos['titulo'] === 'string' ? datos['titulo'].trim() : '';
    if (!titulo) {
      return null;
    }

    const inicio = this.fechaValida(datos['inicio']);
    if (!inicio) {
      // Sin instante no hay evento: no se puede ordenar, mostrar ni recordar.
      return null;
    }

    const finLeido = this.fechaValida(datos['fin']);
    const fin = finLeido && Date.parse(finLeido) >= Date.parse(inicio)
      ? finLeido
      : this.sumarMinutos(inicio, 60);

    const creadoEn = this.fechaValida(datos['creadoEn']) ?? new Date().toISOString();

    return {
      id: datos['id'] != null ? String(datos['id']) : this.nuevoId(),
      titulo,
      descripcion: typeof datos['descripcion'] === 'string' ? datos['descripcion'] : '',
      inicio,
      fin,
      todoElDia: datos['todoElDia'] === true,
      lugar: this.normalizarLugar(datos['lugar']),
      foto: this.normalizarFoto(datos['foto']),
      estado: this.normalizarEstado(datos['estado']),
      asistire: datos['asistire'] === true,
      asistentes: this.normalizarTextos(datos['asistentes']),
      etiquetas: this.normalizarTextos(datos['etiquetas']),
      recordatorios: this.normalizarRecordatorios(datos['recordatorios']),
      origen: this.normalizarOrigen(datos['origen']),
      idExterno: typeof datos['idExterno'] === 'string' ? datos['idExterno'] : null,
      calendarioExterno:
        typeof datos['calendarioExterno'] === 'string' ? datos['calendarioExterno'] : null,
      idRemoto: typeof datos['idRemoto'] === 'string' ? datos['idRemoto'] : null,
      estadoSync: this.normalizarEstadoSync(datos['estadoSync']),
      creadoEn,
      actualizadoEn: this.fechaValida(datos['actualizadoEn']) ?? creadoEn,
      sincronizadoEn: this.fechaValida(datos['sincronizadoEn']),
      version: Number.isFinite(Number(datos['version'])) ? Math.max(1, Number(datos['version'])) : 1,
    };
  }

  // --- Normalizadores de cada campo ---------------------------------------

  private fechaValida(valor: unknown): string | null {
    if (typeof valor !== 'string' || !valor) {
      return null;
    }
    const instante = Date.parse(valor);
    return Number.isFinite(instante) ? new Date(instante).toISOString() : null;
  }

  private sumarMinutos(isoBase: string, minutos: number): string {
    return new Date(Date.parse(isoBase) + minutos * 60_000).toISOString();
  }

  private normalizarEstado(valor: unknown): EstadoEvento {
    const estados: EstadoEvento[] = ['programado', 'en-curso', 'finalizado', 'cancelado'];
    return estados.includes(valor as EstadoEvento) ? (valor as EstadoEvento) : 'programado';
  }

  private normalizarOrigen(valor: unknown): OrigenEvento {
    const origenes: OrigenEvento[] = ['local', 'google', 'outlook', 'ics'];
    return origenes.includes(valor as OrigenEvento) ? (valor as OrigenEvento) : 'local';
  }

  private normalizarEstadoSync(valor: unknown): EstadoSincronizacionEvento {
    const estados: EstadoSincronizacionEvento[] = ['local', 'pendiente', 'sincronizado', 'importado'];
    return estados.includes(valor as EstadoSincronizacionEvento)
      ? (valor as EstadoSincronizacionEvento)
      : 'local';
  }

  private normalizarTextos(valor: unknown): string[] {
    if (!Array.isArray(valor)) {
      return [];
    }
    return valor
      .filter((item): item is string => typeof item === 'string')
      .map((item) => item.trim())
      .filter((item) => item.length > 0);
  }

  private normalizarRecordatorios(valor: unknown): Recordatorio[] {
    if (!Array.isArray(valor)) {
      return [];
    }

    return valor
      .map((item): Recordatorio | null => {
        if (!item || typeof item !== 'object') {
          return null;
        }
        const crudo = item as Record<string, unknown>;
        const minutos = Number(crudo['minutosAntes']);
        const programadoPara = this.fechaValida(crudo['programadoPara']);
        if (!Number.isFinite(minutos) || minutos < 0 || !programadoPara) {
          return null;
        }
        return {
          id: crudo['id'] != null ? String(crudo['id']) : this.nuevoId(),
          minutosAntes: Math.round(minutos),
          programadoPara,
          idNotificacion: Number.isFinite(Number(crudo['idNotificacion']))
            ? Number(crudo['idNotificacion'])
            : 0,
          enviado: crudo['enviado'] === true,
        };
      })
      .filter((item): item is Recordatorio => item !== null);
  }

  private normalizarLugar(valor: unknown): LugarEvento | null {
    if (!valor || typeof valor !== 'object') {
      return null;
    }
    const lugar = valor as Record<string, unknown>;
    const nombre = typeof lugar['nombre'] === 'string' ? lugar['nombre'].trim() : '';
    const direccion = typeof lugar['direccion'] === 'string' ? lugar['direccion'].trim() : '';
    const coordenadas = this.normalizarCoordenadas(lugar['coordenadas']);

    if (!nombre && !direccion && !coordenadas) {
      return null;
    }

    return {
      nombre,
      direccion,
      coordenadas,
      detalle: typeof lugar['detalle'] === 'string' ? lugar['detalle'] : null,
    };
  }

  private normalizarCoordenadas(valor: unknown): CoordenadasEvento | null {
    if (!valor || typeof valor !== 'object') {
      return null;
    }
    const punto = valor as Record<string, unknown>;
    const latitud = Number(punto['latitud']);
    const longitud = Number(punto['longitud']);
    // Fuera de rango no es una coordenada: es un dato corrupto.
    if (!Number.isFinite(latitud) || Math.abs(latitud) > 90) {
      return null;
    }
    if (!Number.isFinite(longitud) || Math.abs(longitud) > 180) {
      return null;
    }
    const precision = Number(punto['precisionMetros']);
    return {
      latitud,
      longitud,
      precisionMetros: Number.isFinite(precision) ? precision : 0,
      obtenidaEn: this.fechaValida(punto['obtenidaEn']) ?? new Date().toISOString(),
    };
  }

  private normalizarFoto(valor: unknown): FotoEvento | null {
    if (!valor || typeof valor !== 'object') {
      return null;
    }
    const foto = valor as Record<string, unknown>;
    if (typeof foto['src'] !== 'string' || !foto['src']) {
      return null;
    }
    return {
      src: foto['src'],
      uri: typeof foto['uri'] === 'string' ? foto['uri'] : undefined,
      formato: typeof foto['formato'] === 'string' ? foto['formato'] : 'jpeg',
      capturadaEn:
        this.fechaValida(foto['capturadaEn']) ?? new Date().toISOString(),
    };
  }

  private nuevoId(): string {
    if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
      return crypto.randomUUID();
    }
    return `${Date.now()}-${Math.floor(Math.random() * 1_000_000)}`;
  }
}
