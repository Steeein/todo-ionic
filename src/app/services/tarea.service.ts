import { Injectable, inject } from '@angular/core';
import { BehaviorSubject, Observable } from 'rxjs';

import { AuthService } from '../core/auth.service';
import { RegistroService } from '../core/registro.service';
import { RendimientoService } from '../core/rendimiento.service';
import { DatosTarea, Tarea } from '../models/tarea.model';
import { AlmacenamientoService } from './almacenamiento.service';
import { ApiService } from './api.service';
import { CamaraService } from './camara.service';
import {
  ResultadoImportacion,
  ResultadoSincronizacion,
  SincronizacionService,
} from './sincronizacion.service';

/**
 * Estado y operaciones de la lista de tareas.
 *
 * Patrones aplicados:
 *  - "Observer": la lista se publica en `tareas$`, de modo que cualquier
 *    página suscrita se actualiza sola.
 *  - "Repository": la persistencia se delega en `AlmacenamientoService`, que
 *    ahora guarda cifrado y por usuario.
 *
 * Novedad de la Unidad 3: toda escritura marca la tarea como `pendiente` y
 * actualiza `actualizadaEn`. El envío al servicio remoto es una operación
 * aparte (`sincronizar`), nunca un efecto secundario de guardar. Así la
 * aplicación responde igual de rápido con o sin red, y la sincronización se
 * puede reintentar sin repetir el trabajo del usuario.
 *
 * `inicializar()` es sensible a la sesión: al cambiar de usuario vuelve a
 * leer, porque la bodega es distinta y está cifrada con otra clave.
 */
@Injectable({ providedIn: 'root' })
export class TareaService {
  private readonly _tareas = new BehaviorSubject<Tarea[]>([]);
  private usuarioCargado: string | null = null;

  readonly tareas$: Observable<Tarea[]> = this._tareas.asObservable();

  private readonly almacenamiento = inject(AlmacenamientoService);
  private readonly camara = inject(CamaraService);
  private readonly auth = inject(AuthService);
  private readonly sincronizacion = inject(SincronizacionService);
  private readonly api = inject(ApiService);
  private readonly registro = inject(RegistroService);
  private readonly rendimiento = inject(RendimientoService);

  constructor() {
    this.rendimiento.definirUmbral('tareas:inicializar', 500);
  }

  /**
   * Carga las tareas del usuario con sesión abierta. Es idempotente para un
   * mismo usuario y vuelve a leer cuando la sesión cambia.
   */
  async inicializar(): Promise<void> {
    const sesion = this.auth.sesionActual();

    if (!sesion) {
      this.usuarioCargado = null;
      this._tareas.next([]);
      return;
    }
    if (this.usuarioCargado === sesion.id) {
      return;
    }

    await this.rendimiento.medir('tareas:inicializar', async () => {
      this.usuarioCargado = sesion.id;
      const tareas = await this.almacenamiento.cargar();
      this._tareas.next(tareas);
      this.registro.info('Tareas', 'Lista cargada', { tareas: tareas.length });
    });
  }

  /** Vacía la lista en memoria. Se llama al cerrar sesión. */
  olvidar(): void {
    this.usuarioCargado = null;
    this._tareas.next([]);
  }

  listar(): Tarea[] {
    return this._tareas.value;
  }

  buscar(id: string): Tarea | undefined {
    return this._tareas.value.find((tarea) => tarea.id === id);
  }

  /** Cuántas tareas hay en cada estado de sincronización. */
  resumenSincronizacion(): { total: number; pendientes: number; sincronizadas: number } {
    const tareas = this._tareas.value;
    return {
      total: tareas.length,
      pendientes: this.sincronizacion.pendientes(tareas).length,
      sincronizadas: tareas.filter((tarea) => tarea.estadoSync === 'sincronizada').length,
    };
  }

  async agregar(datos: DatosTarea): Promise<Tarea> {
    const ahora = new Date().toISOString();
    const tarea: Tarea = {
      id: this.nuevoId(),
      titulo: datos.titulo.trim(),
      descripcion: datos.descripcion.trim(),
      completada: false,
      creadaEn: ahora,
      foto: datos.foto,
      ubicacion: datos.ubicacion,
      idRemoto: null,
      estadoSync: 'pendiente',
      actualizadaEn: ahora,
      sincronizadaEn: null,
    };

    await this.publicar([...this._tareas.value, tarea]);
    this.registro.info('Tareas', 'Tarea creada', {
      tareaId: tarea.id,
      conFoto: !!tarea.foto,
      conUbicacion: !!tarea.ubicacion,
    });
    return tarea;
  }

  async actualizar(id: string, datos: DatosTarea): Promise<void> {
    const anterior = this.buscar(id);
    if (!anterior) {
      return;
    }

    // Si la foto fue reemplazada, se borra el archivo antiguo del dispositivo.
    if (anterior.foto && anterior.foto.uri !== datos.foto?.uri) {
      await this.camara.eliminar(anterior.foto);
    }

    await this.publicar(
      this._tareas.value.map((tarea) =>
        tarea.id === id
          ? {
              ...tarea,
              titulo: datos.titulo.trim(),
              descripcion: datos.descripcion.trim(),
              foto: datos.foto,
              ubicacion: datos.ubicacion,
              estadoSync: 'pendiente' as const,
              actualizadaEn: new Date().toISOString(),
            }
          : tarea,
      ),
    );
  }

  async alternarCompletada(id: string): Promise<void> {
    await this.publicar(
      this._tareas.value.map((tarea) =>
        tarea.id === id
          ? {
              ...tarea,
              completada: !tarea.completada,
              estadoSync: 'pendiente' as const,
              actualizadaEn: new Date().toISOString(),
            }
          : tarea,
      ),
    );
  }

  async eliminar(id: string): Promise<void> {
    const tarea = this.buscar(id);
    if (!tarea) {
      return;
    }

    await this.camara.eliminar(tarea.foto);
    if (tarea.idRemoto) {
      // El borrado remoto no bloquea al usuario: si falla, la tarea ya no
      // está en el dispositivo y el servicio queda consistente en la próxima
      // sincronización completa.
      await this.api.eliminarRemota(tarea.idRemoto).catch(() => undefined);
    }
    await this.publicar(this._tareas.value.filter((item) => item.id !== id));
    this.registro.info('Tareas', 'Tarea eliminada', { tareaId: id });
  }

  /** Envía las tareas pendientes al servicio remoto. */
  async sincronizar(): Promise<ResultadoSincronizacion> {
    const resultado = await this.sincronizacion.sincronizar(this._tareas.value);
    if (resultado.tareas !== this._tareas.value) {
      await this.publicarSinMarcar(resultado.tareas);
    }
    return resultado;
  }

  /** Trae tareas desde la API externa y las suma a la lista. */
  async importarDesdeApi(limite?: number): Promise<ResultadoImportacion> {
    const resultado = await this.sincronizacion.importar(this._tareas.value, limite);
    if (resultado.importadas > 0) {
      await this.publicarSinMarcar(resultado.tareas);
    }
    return resultado;
  }

  private async publicar(tareas: Tarea[]): Promise<void> {
    this._tareas.next(tareas);
    await this.almacenamiento.guardar(tareas);
  }

  /**
   * Igual que `publicar`, pero para listas que ya traen su estado de
   * sincronización resuelto (resultado de sincronizar o importar).
   */
  private async publicarSinMarcar(tareas: Tarea[]): Promise<void> {
    this._tareas.next(tareas);
    await this.almacenamiento.guardar(tareas);
  }

  private nuevoId(): string {
    if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
      return crypto.randomUUID();
    }
    return `${Date.now()}-${Math.floor(Math.random() * 1_000_000)}`;
  }
}
