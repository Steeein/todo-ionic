import { Injectable, inject } from '@angular/core';
import { BehaviorSubject, Observable } from 'rxjs';

import { AuthService } from '../core/auth.service';
import { BodegaService } from '../core/bodega.service';
import { RegistroService } from '../core/registro.service';
import {
  PREFERENCIAS_NOTIFICACION_INICIALES,
  PreferenciasNotificacion,
} from '../models/notificacion.model';

/** Datos editables del perfil. El correo no lo es: identifica la cuenta. */
export interface PerfilUsuario {
  nombre: string;
  /** Texto corto que el usuario escribe sobre sí mismo. */
  presentacion: string;
  /** Zona horaria IANA; se usa al exportar a los calendarios externos. */
  zonaHoraria: string;
  /** Minutos de anticipación que la aplicación propone al crear un evento. */
  recordatorioFavorito: number;
}

const PERFIL_INICIAL: PerfilUsuario = {
  nombre: '',
  presentacion: '',
  zonaHoraria: 'America/Santiago',
  recordatorioFavorito: 60,
};

/**
 * Perfil del usuario y preferencias de notificación.
 *
 * El enunciado pide "perfiles de usuario que permitan a los usuarios gestionar
 * sus eventos y preferencias de notificación". Son dos cosas que conviene
 * tener juntas y separadas del resto:
 *
 *  - **Juntas**, porque se editan en la misma pantalla y se guardan en la
 *    misma operación: si el usuario cambia su nombre y apaga el resumen
 *    diario, no tiene por qué pulsar guardar dos veces.
 *  - **Separadas de `AuthService`**, porque la autenticación tiene que seguir
 *    siendo lo más pequeña y auditable posible. Mezclar ahí preferencias de
 *    presentación habría hecho crecer el servicio que custodia las claves, que
 *    es justo el que menos debe cambiar.
 *
 * Todo se guarda en la bodega cifrada del usuario: dos cuentas en el mismo
 * teléfono no ven ni el perfil ni las preferencias de la otra.
 *
 * `preferencias$` es un observable y no una lectura puntual a propósito. Quien
 * programa recordatorios necesita el valor **vigente**, no el que había cuando
 * arrancó la pantalla; publicarlo evita el error clásico de desactivar los
 * avisos y seguir recibiéndolos porque alguien se quedó con una copia vieja.
 */
@Injectable({ providedIn: 'root' })
export class PerfilService {
  static readonly ESPACIO_PERFIL = 'perfil';
  static readonly ESPACIO_NOTIFICACIONES = 'preferencias-notificacion';

  private readonly bodega = inject(BodegaService);
  private readonly auth = inject(AuthService);
  private readonly registro = inject(RegistroService);

  private readonly _perfil = new BehaviorSubject<PerfilUsuario>({ ...PERFIL_INICIAL });
  private readonly _preferencias = new BehaviorSubject<PreferenciasNotificacion>({
    ...PREFERENCIAS_NOTIFICACION_INICIALES,
  });

  readonly perfil$: Observable<PerfilUsuario> = this._perfil.asObservable();
  readonly preferencias$: Observable<PreferenciasNotificacion> = this._preferencias.asObservable();

  private usuarioCargado: string | null = null;

  /** Carga el perfil del usuario con la sesión abierta. Idempotente. */
  async inicializar(): Promise<void> {
    const sesion = this.auth.sesionActual();
    if (!sesion) {
      this.usuarioCargado = null;
      this._perfil.next({ ...PERFIL_INICIAL });
      this._preferencias.next({ ...PREFERENCIAS_NOTIFICACION_INICIALES });
      return;
    }
    if (this.usuarioCargado === sesion.id) {
      return;
    }

    this.usuarioCargado = sesion.id;

    const perfil = await this.bodega.leerObjeto<PerfilUsuario>(PerfilService.ESPACIO_PERFIL, {
      ...PERFIL_INICIAL,
      // Si nunca guardó un perfil, se parte del nombre con que se registró.
      nombre: sesion.nombre,
    });
    const preferencias = await this.bodega.leerObjeto<PreferenciasNotificacion>(
      PerfilService.ESPACIO_NOTIFICACIONES,
      PREFERENCIAS_NOTIFICACION_INICIALES,
    );

    this._perfil.next(this.normalizarPerfil(perfil, sesion.nombre));
    this._preferencias.next(this.normalizarPreferencias(preferencias));
    this.registro.info('Perfil', 'Perfil y preferencias cargados');
  }

  /** Vacía el estado en memoria. Se llama al cerrar sesión. */
  olvidar(): void {
    this.usuarioCargado = null;
    this._perfil.next({ ...PERFIL_INICIAL });
    this._preferencias.next({ ...PREFERENCIAS_NOTIFICACION_INICIALES });
  }

  perfil(): PerfilUsuario {
    return this._perfil.value;
  }

  preferencias(): PreferenciasNotificacion {
    return this._preferencias.value;
  }

  /** Correo de la cuenta, que no es editable. */
  correo(): string {
    return this.auth.sesionActual()?.correo ?? '';
  }

  /** Guarda cambios parciales del perfil. */
  async guardarPerfil(cambios: Partial<PerfilUsuario>): Promise<boolean> {
    const nuevo = this.normalizarPerfil(
      { ...this._perfil.value, ...cambios },
      this.auth.sesionActual()?.nombre ?? '',
    );
    const ok = await this.bodega.escribir(PerfilService.ESPACIO_PERFIL, nuevo);
    if (ok) {
      this._perfil.next(nuevo);
      this.registro.info('Perfil', 'Perfil actualizado');
    }
    return ok;
  }

  /** Guarda cambios parciales de las preferencias de notificación. */
  async guardarPreferencias(cambios: Partial<PreferenciasNotificacion>): Promise<boolean> {
    const nuevas = this.normalizarPreferencias({ ...this._preferencias.value, ...cambios });
    const ok = await this.bodega.escribir(PerfilService.ESPACIO_NOTIFICACIONES, nuevas);
    if (ok) {
      this._preferencias.next(nuevas);
      this.registro.info('Perfil', 'Preferencias de notificación actualizadas', {
        activas: nuevas.activas,
        recordatorios: nuevas.recordatorios,
      });
    }
    return ok;
  }

  // --- Normalización ------------------------------------------------------

  private normalizarPerfil(perfil: PerfilUsuario, nombreDeSesion: string): PerfilUsuario {
    const nombre = (perfil.nombre ?? '').trim() || nombreDeSesion;
    const recordatorio = Number(perfil.recordatorioFavorito);

    return {
      nombre: nombre.slice(0, 60),
      presentacion: (perfil.presentacion ?? '').trim().slice(0, 160),
      zonaHoraria: (perfil.zonaHoraria ?? '').trim() || PERFIL_INICIAL.zonaHoraria,
      recordatorioFavorito:
        Number.isFinite(recordatorio) && recordatorio >= 0 && recordatorio <= 10_080
          ? Math.round(recordatorio)
          : PERFIL_INICIAL.recordatorioFavorito,
    };
  }

  /**
   * Deja las preferencias en un estado que el resto del código pueda usar sin
   * volver a validarlas: las horas en `HH:mm`, las anticipaciones ordenadas y
   * sin repetir, y nunca una lista vacía de anticipaciones cuando los
   * recordatorios están activos (eso dejaría eventos sin ningún aviso sin que
   * el usuario lo hubiera pedido).
   */
  private normalizarPreferencias(preferencias: PreferenciasNotificacion): PreferenciasNotificacion {
    const minutos = Array.isArray(preferencias.minutosPorOmision)
      ? preferencias.minutosPorOmision
          .map((valor) => Math.round(Number(valor)))
          .filter((valor) => Number.isFinite(valor) && valor >= 0 && valor <= 10_080)
      : [];

    const unicos = [...new Set(minutos)].sort((a, b) => b - a);

    return {
      activas: preferencias.activas !== false,
      recordatorios: preferencias.recordatorios !== false,
      minutosPorOmision: unicos.length
        ? unicos
        : [...PREFERENCIAS_NOTIFICACION_INICIALES.minutosPorOmision],
      cambiosDeEvento: preferencias.cambiosDeEvento !== false,
      resumenDiario: preferencias.resumenDiario === true,
      horaResumen: this.horaValida(preferencias.horaResumen, '08:00'),
      silencioDesde: this.horaValida(preferencias.silencioDesde, '23:00'),
      silencioHasta: this.horaValida(preferencias.silencioHasta, '07:00'),
    };
  }

  private horaValida(valor: string, porOmision: string): string {
    return /^([01]\d|2[0-3]):[0-5]\d$/.test(valor ?? '') ? valor : porOmision;
  }
}
