import { Injectable, inject } from '@angular/core';
import { Network } from '@capacitor/network';
import { BehaviorSubject, Observable } from 'rxjs';

import { RegistroService } from '../core/registro.service';
import { RendimientoService } from '../core/rendimiento.service';
import { Tarea } from '../models/tarea.model';
import { ApiService, TareaRemota } from './api.service';

export interface ResultadoSincronizacion {
  ok: boolean;
  mensaje: string;
  enviadas: number;
  fallidas: number;
  tareas: Tarea[];
}

export interface ResultadoImportacion {
  ok: boolean;
  mensaje: string;
  importadas: number;
  omitidas: number;
  tareas: Tarea[];
}

export interface EstadoConexion {
  enLinea: boolean;
  tipo: string;
}

/**
 * Sincronización de las tareas con el servicio remoto.
 *
 * El criterio de diseño es que **la aplicación tiene que seguir siendo útil
 * sin red**. Por eso el flujo nunca es "guardar en el servidor y luego
 * mostrar", sino al revés: la tarea se guarda siempre en el dispositivo y
 * queda marcada como `pendiente`; la sincronización es una operación aparte
 * que se puede reintentar más tarde. Esto es lo que permite probar la
 * aplicación en el emulador con la red cortada o en perfil GPRS sin que se
 * rompa.
 *
 * Resolución de conflictos: gana la escritura más reciente, comparando
 * `actualizadaEn` con la marca de tiempo remota. Es la regla más simple que
 * resulta predecible para el usuario, y queda aislada en `resolverConflicto()`
 * por si más adelante se cambia por una fusión campo a campo.
 *
 * Qué no se envía al servicio remoto: la fotografía y las coordenadas. Son los
 * datos más sensibles que maneja la aplicación y el servicio de pruebas no
 * ofrece garantías sobre ellos, así que se quedan cifrados en el dispositivo.
 * La decisión está aquí, en un solo lugar, y no repartida por las páginas.
 */
@Injectable({ providedIn: 'root' })
export class SincronizacionService {
  private readonly api = inject(ApiService);
  private readonly registro = inject(RegistroService);
  private readonly rendimiento = inject(RendimientoService);

  private readonly _sincronizando = new BehaviorSubject<boolean>(false);
  readonly sincronizando$: Observable<boolean> = this._sincronizando.asObservable();

  constructor() {
    this.rendimiento.definirUmbral('sync:sincronizar', 10_000);
    this.rendimiento.definirUmbral('sync:importar', 10_000);
  }

  /**
   * Estado de la conexión según el plugin de red. Si el plugin no está
   * disponible (navegador de escritorio), se usa `navigator.onLine`.
   */
  async estadoConexion(): Promise<EstadoConexion> {
    try {
      const estado = await Network.getStatus();
      return { enLinea: estado.connected, tipo: estado.connectionType };
    } catch {
      const enLinea = typeof navigator === 'undefined' || navigator.onLine !== false;
      return { enLinea, tipo: 'desconocido' };
    }
  }

  /** Tareas que todavía no llegaron al servicio remoto. */
  pendientes(tareas: Tarea[]): Tarea[] {
    return tareas.filter((tarea) => tarea.estadoSync === 'pendiente' || tarea.estadoSync === 'local');
  }

  /**
   * Envía al servicio remoto todas las tareas pendientes y devuelve la lista
   * actualizada. Las que fallan conservan su estado `pendiente`: no se pierden
   * ni se marcan como sincronizadas por error.
   */
  async sincronizar(tareas: Tarea[]): Promise<ResultadoSincronizacion> {
    return this.rendimiento.medir('sync:sincronizar', async () => {
      const conexion = await this.estadoConexion();
      if (!conexion.enLinea) {
        this.registro.aviso('Sync', 'Sincronización omitida: el dispositivo está sin conexión');
        return {
          ok: false,
          mensaje: 'Sin conexión. Las tareas quedan guardadas y se enviarán más tarde.',
          enviadas: 0,
          fallidas: 0,
          tareas,
        };
      }

      const porEnviar = this.pendientes(tareas);
      if (!porEnviar.length) {
        return {
          ok: true,
          mensaje: 'No hay cambios pendientes de enviar.',
          enviadas: 0,
          fallidas: 0,
          tareas,
        };
      }

      this._sincronizando.next(true);
      this.registro.info('Sync', 'Sincronización iniciada', { pendientes: porEnviar.length });

      let enviadas = 0;
      let fallidas = 0;
      const actualizadas = [...tareas];

      try {
        for (const tarea of porEnviar) {
          const carga = this.aFormatoRemoto(tarea);
          const respuesta = tarea.idRemoto
            ? await this.api.actualizarRemota(tarea.idRemoto, carga)
            : await this.api.crearRemota(carga);

          const indice = actualizadas.findIndex((item) => item.id === tarea.id);
          if (indice === -1) {
            continue;
          }

          if (respuesta.ok) {
            enviadas++;
            actualizadas[indice] = {
              ...tarea,
              idRemoto: tarea.idRemoto ?? this.idDeRespuesta(respuesta.datos),
              estadoSync: 'sincronizada',
              sincronizadaEn: new Date().toISOString(),
            };
          } else {
            fallidas++;
            actualizadas[indice] = { ...tarea, estadoSync: 'pendiente' };
            this.registro.aviso('Sync', 'Una tarea no se pudo enviar', {
              tareaId: tarea.id,
              codigo: respuesta.codigo,
            });
          }
        }
      } finally {
        this._sincronizando.next(false);
      }

      const mensaje = fallidas
        ? `Se enviaron ${enviadas} tarea(s); ${fallidas} quedaron pendientes.`
        : `Se enviaron ${enviadas} tarea(s) al servicio remoto.`;

      this.registro.info('Sync', 'Sincronización terminada', { enviadas, fallidas });
      return { ok: fallidas === 0, mensaje, enviadas, fallidas, tareas: actualizadas };
    });
  }

  /**
   * Trae tareas desde la API externa y las convierte al modelo local.
   * Descarta las que ya existen (comparando `idRemoto`), de modo que importar
   * dos veces no duplica la lista.
   */
  async importar(tareasActuales: Tarea[], limite?: number): Promise<ResultadoImportacion> {
    return this.rendimiento.medir('sync:importar', async () => {
      const conexion = await this.estadoConexion();
      if (!conexion.enLinea) {
        return {
          ok: false,
          mensaje: 'Sin conexión. No se pueden importar tareas ahora.',
          importadas: 0,
          omitidas: 0,
          tareas: tareasActuales,
        };
      }

      const respuesta = await this.api.listarRemotas(limite);
      if (!respuesta.ok || !respuesta.datos) {
        this.registro.aviso('Sync', 'La importación no devolvió datos', {
          codigo: respuesta.codigo,
        });
        return {
          ok: false,
          mensaje: respuesta.mensaje,
          importadas: 0,
          omitidas: 0,
          tareas: tareasActuales,
        };
      }

      const yaConocidos = new Set(
        tareasActuales.map((tarea) => tarea.idRemoto).filter((id): id is string => !!id),
      );

      const nuevas: Tarea[] = [];
      let omitidas = 0;

      for (const remota of respuesta.datos) {
        const idRemoto = remota.id != null ? String(remota.id) : null;
        if (idRemoto && yaConocidos.has(idRemoto)) {
          omitidas++;
          continue;
        }
        nuevas.push(this.desdeFormatoRemoto(remota, idRemoto));
        if (idRemoto) {
          yaConocidos.add(idRemoto);
        }
      }

      this.registro.info('Sync', 'Importación completada', {
        importadas: nuevas.length,
        omitidas,
      });

      return {
        ok: true,
        mensaje: omitidas
          ? `Se importaron ${nuevas.length} tarea(s); ${omitidas} ya estaban en la lista.`
          : `Se importaron ${nuevas.length} tarea(s) desde el servicio remoto.`,
        importadas: nuevas.length,
        omitidas,
        tareas: [...tareasActuales, ...nuevas],
      };
    });
  }

  /**
   * Decide qué versión de una tarea prevalece. Gana la más reciente; ante
   * empate exacto se conserva la local, porque es la que el usuario tiene
   * delante.
   */
  resolverConflicto(local: Tarea, marcaRemotaIso: string | null): 'local' | 'remota' {
    if (!marcaRemotaIso) {
      return 'local';
    }
    const remota = Date.parse(marcaRemotaIso);
    const propia = Date.parse(local.actualizadaEn);
    if (!Number.isFinite(remota) || !Number.isFinite(propia)) {
      return 'local';
    }
    return remota > propia ? 'remota' : 'local';
  }

  /**
   * Convierte una tarea local al formato de la API.
   * No se envían ni la foto ni las coordenadas.
   */
  private aFormatoRemoto(tarea: Tarea): TareaRemota {
    return { title: tarea.titulo, completed: tarea.completada };
  }

  private desdeFormatoRemoto(remota: TareaRemota, idRemoto: string | null): Tarea {
    const ahora = new Date().toISOString();
    return {
      id: this.nuevoId(),
      titulo: remota.title.trim(),
      descripcion: 'Importada desde el servicio remoto.',
      completada: remota.completed === true,
      creadaEn: ahora,
      foto: null,
      ubicacion: null,
      idRemoto,
      estadoSync: 'importada',
      actualizadaEn: ahora,
      sincronizadaEn: ahora,
    };
  }

  private idDeRespuesta(datos: TareaRemota | null): string | null {
    return datos?.id != null ? String(datos.id) : null;
  }

  private nuevoId(): string {
    if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
      return crypto.randomUUID();
    }
    return `${Date.now()}-${Math.floor(Math.random() * 1_000_000)}`;
  }
}
