import { ChangeDetectorRef, Component, OnDestroy, OnInit, inject } from '@angular/core';
import { ToastController } from '@ionic/angular/lazy';
import { addIcons } from 'ionicons';
import {
  checkmarkDoneOutline,
  mailOutline,
  moonOutline,
  notificationsOffOutline,
  notificationsOutline,
  personCircleOutline,
  refreshOutline,
  saveOutline,
  timeOutline,
  trashOutline,
} from 'ionicons/icons';
import { Subscription } from 'rxjs';

import { AccesibilidadService } from '../core/accesibilidad.service';
import { AvisoNotificacion, EstadoPush, PreferenciasNotificacion } from '../models/notificacion.model';
import { EventoService } from '../services/evento.service';
import { NotificacionesService } from '../services/notificaciones.service';
import { PerfilService, PerfilUsuario } from '../services/perfil.service';

/** Anticipaciones que se ofrecen como valor por omisión del perfil. */
const ANTICIPACIONES = [
  { minutos: 0, texto: 'Al comenzar' },
  { minutos: 10, texto: '10 minutos antes' },
  { minutos: 30, texto: '30 minutos antes' },
  { minutos: 60, texto: '1 hora antes' },
  { minutos: 180, texto: '3 horas antes' },
  { minutos: 1440, texto: '1 día antes' },
];

/**
 * Perfil del usuario y preferencias de notificación.
 *
 * ## Una decisión que se nota al usarla
 *
 * Los interruptores guardan **al tocarlos**, no al pulsar un botón "Guardar".
 * En un teléfono, un formulario de preferencias con botón de guardar acaba
 * siempre igual: el usuario cambia el interruptor, sale de la pantalla y
 * pierde el cambio sin enterarse. Los campos de texto sí tienen botón, porque
 * ahí guardar en cada tecla sería absurdo.
 *
 * Cambiar las preferencias de recordatorio **reprograma la agenda entera**. Es
 * lo que diferencia una preferencia de verdad de una casilla decorativa: si
 * sólo se aplicara a los eventos nuevos, el usuario que apaga los avisos
 * seguiría recibiendo los de todo lo que ya tenía anotado.
 */
@Component({
  selector: 'app-perfil',
  templateUrl: './perfil.page.html',
  styleUrls: ['./perfil.page.scss'],
  standalone: false,
})
export class PerfilPage implements OnInit, OnDestroy {
  readonly anticipaciones = ANTICIPACIONES;

  perfil: PerfilUsuario = {
    nombre: '',
    presentacion: '',
    zonaHoraria: 'America/Santiago',
    recordatorioFavorito: 60,
  };

  preferencias: PreferenciasNotificacion | null = null;
  estadoPush: EstadoPush | null = null;
  avisos: AvisoNotificacion[] = [];

  correo = '';
  guardandoPerfil = false;
  registrandoPush = false;

  private suscripciones: Subscription[] = [];

  private readonly perfilService = inject(PerfilService);
  private readonly notificaciones = inject(NotificacionesService);
  private readonly eventos = inject(EventoService);
  private readonly accesibilidad = inject(AccesibilidadService);
  private readonly toastCtrl = inject(ToastController);
  private readonly cdr = inject(ChangeDetectorRef);

  constructor() {
    addIcons({
      checkmarkDoneOutline,
      mailOutline,
      moonOutline,
      notificationsOffOutline,
      notificationsOutline,
      personCircleOutline,
      refreshOutline,
      saveOutline,
      timeOutline,
      trashOutline,
    });
  }

  async ngOnInit(): Promise<void> {
    this.suscripciones.push(
      this.perfilService.perfil$.subscribe((perfil) => {
        this.perfil = { ...perfil };
        this.cdr.markForCheck();
      }),
      this.perfilService.preferencias$.subscribe((preferencias) => {
        this.preferencias = { ...preferencias };
        this.cdr.markForCheck();
      }),
      this.notificaciones.estadoPush$.subscribe((estado) => {
        this.estadoPush = estado;
        this.cdr.markForCheck();
      }),
      this.notificaciones.avisos$.subscribe((avisos) => {
        this.avisos = avisos;
        this.cdr.markForCheck();
      }),
    );

    await this.perfilService.inicializar();
    this.correo = this.perfilService.correo();
    this.cdr.markForCheck();
  }

  ngOnDestroy(): void {
    this.suscripciones.forEach((suscripcion) => suscripcion.unsubscribe());
  }

  // --- Perfil -------------------------------------------------------------

  async guardarPerfil(): Promise<void> {
    if (this.guardandoPerfil) {
      return;
    }
    this.guardandoPerfil = true;
    try {
      const ok = await this.perfilService.guardarPerfil(this.perfil);
      await this.avisar(ok ? 'Perfil guardado.' : 'No se pudo guardar el perfil.', ok ? 'success' : 'danger');
    } finally {
      this.guardandoPerfil = false;
      this.cdr.markForCheck();
    }
  }

  // --- Preferencias de notificación ---------------------------------------

  /**
   * Guarda un cambio y, si afecta a los recordatorios, reprograma la agenda.
   * `reprogramar` se decide por el campo tocado y no siempre, porque recorrer
   * todos los eventos cuesta y no tiene sentido al cambiar la hora del resumen
   * diario.
   */
  async cambiar<K extends keyof PreferenciasNotificacion>(
    campo: K,
    valor: PreferenciasNotificacion[K],
    reprogramar = false,
  ): Promise<void> {
    if (!this.preferencias) {
      return;
    }

    this.preferencias = { ...this.preferencias, [campo]: valor };
    const ok = await this.perfilService.guardarPreferencias({ [campo]: valor } as Partial<PreferenciasNotificacion>);

    if (!ok) {
      await this.avisar('No se pudo guardar la preferencia.', 'danger');
      return;
    }

    if (reprogramar) {
      const programados = await this.eventos.reprogramarTodos();
      await this.avisar(
        programados
          ? `Preferencia guardada. ${programados} recordatorio(s) reprogramado(s).`
          : 'Preferencia guardada. No quedaron recordatorios activos.',
        'success',
      );
      return;
    }

    await this.avisar('Preferencia guardada.', 'success');
  }

  /** `true` si las notificaciones están encendidas y así lo exigen los controles. */
  get avisosActivos(): boolean {
    return this.preferencias?.activas === true;
  }

  // --- Push ---------------------------------------------------------------

  /** Pide el permiso y registra el dispositivo en el servicio push. */
  async registrarPush(): Promise<void> {
    if (this.registrandoPush) {
      return;
    }
    this.registrandoPush = true;
    try {
      const estado = await this.notificaciones.registrarPush();
      await this.avisar(
        estado.registrado
          ? 'Dispositivo registrado en el servicio de notificaciones.'
          : (estado.ultimoError ?? 'No se pudo registrar.'),
        estado.registrado ? 'success' : 'warning',
      );
    } finally {
      this.registrandoPush = false;
      this.cdr.markForCheck();
    }
  }

  /**
   * Dispara un aviso de prueba.
   *
   * Es la forma de comprobar, desde el propio teléfono y sin servidor, que la
   * cadena completa funciona: permiso concedido, canal creado, aviso mostrado
   * y recibido en la bandeja. Las pruebas de extremo a extremo usan este mismo
   * botón.
   */
  async probarAviso(): Promise<void> {
    const aviso = await this.notificaciones.avisarAhora(
      'Aviso de prueba',
      'Si ves esto, las notificaciones de Mis Eventos funcionan en este dispositivo.',
      { motivo: 'prueba' },
    );
    await this.avisar(`Aviso entregado por el canal "${aviso.canal}".`, 'success');
  }

  marcarLeido(aviso: AvisoNotificacion): void {
    this.notificaciones.marcarLeido(aviso.id);
    this.accesibilidad.anunciar('Aviso marcado como leído.');
  }

  limpiarAvisos(): void {
    this.notificaciones.limpiarAvisos();
    this.accesibilidad.anunciar('Bandeja de avisos vaciada.');
  }

  /** Token truncado: completo identifica al dispositivo del usuario. */
  get tokenVisible(): string {
    const token = this.estadoPush?.token;
    if (!token) {
      return 'sin token';
    }
    return token.length > 16 ? `${token.slice(0, 8)}…${token.slice(-6)}` : token;
  }

  textoCanal(canal: string): string {
    switch (canal) {
      case 'push':
        return 'push (servidor)';
      case 'local':
        return 'local (teléfono)';
      default:
        return 'navegador';
    }
  }

  horaLegible(iso: string): string {
    return new Date(iso).toLocaleString('es-CL', {
      day: '2-digit',
      month: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
    });
  }

  private async avisar(mensaje: string, color: string): Promise<void> {
    const toast = await this.toastCtrl.create({
      message: mensaje,
      duration: 2600,
      color,
      position: 'bottom',
    });
    await toast.present();
    this.accesibilidad.anunciar(mensaje, color === 'danger');
  }
}
