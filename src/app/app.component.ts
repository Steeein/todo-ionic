import { Component, OnDestroy, OnInit, inject } from '@angular/core';
import { Router } from '@angular/router';
import { AlertController } from '@ionic/angular/lazy';
import { addIcons } from 'ionicons';
import {
  accessibilityOutline,
  bugOutline,
  calendarNumberOutline,
  calendarOutline,
  hardwareChipOutline,
  informationCircleOutline,
  listOutline,
  logOutOutline,
  personCircleOutline,
} from 'ionicons/icons';
import { Subscription } from 'rxjs';

import { AccesibilidadService } from './core/accesibilidad.service';
import { AuthService } from './core/auth.service';
import { SesionUsuario } from './models/usuario.model';
import { CalendarioService } from './services/calendario.service';
import { EventoService } from './services/evento.service';
import { NotificacionesService } from './services/notificaciones.service';
import { PerfilService } from './services/perfil.service';
import { TareaService } from './services/tarea.service';

@Component({
  selector: 'app-root',
  templateUrl: 'app.component.html',
  styleUrls: ['app.component.scss'],
  standalone: false,
})
export class AppComponent implements OnInit, OnDestroy {
  /**
   * Menú lateral.
   *
   * El orden refleja la frecuencia de uso, no la historia del proyecto: la
   * agenda primero, porque es para lo que se abre la aplicación; las tareas de
   * las unidades anteriores más abajo; y las pantallas técnicas —periféricos y
   * diagnóstico— al final, agrupadas aparte.
   */
  paginas = [
    { titulo: 'Mis Eventos', ruta: '/eventos', icono: 'calendar-outline' },
    { titulo: 'Calendarios', ruta: '/calendario', icono: 'calendar-number-outline' },
    { titulo: 'Mi perfil', ruta: '/perfil', icono: 'person-circle-outline' },
    { titulo: 'Accesibilidad', ruta: '/accesibilidad', icono: 'accessibility-outline' },
    { titulo: 'Mis Tareas', ruta: '/home', icono: 'list-outline' },
    { titulo: 'Periféricos', ruta: '/perifericos', icono: 'hardware-chip-outline' },
    { titulo: 'Diagnóstico', ruta: '/diagnostico', icono: 'bug-outline' },
    { titulo: 'Acerca de', ruta: '/acerca', icono: 'information-circle-outline' },
  ];

  sesion: SesionUsuario | null = null;
  avisosSinLeer = 0;

  private suscripciones: Subscription[] = [];

  private readonly auth = inject(AuthService);
  private readonly tareas = inject(TareaService);
  private readonly eventos = inject(EventoService);
  private readonly perfil = inject(PerfilService);
  private readonly calendario = inject(CalendarioService);
  private readonly notificaciones = inject(NotificacionesService);
  private readonly accesibilidad = inject(AccesibilidadService);
  private readonly router = inject(Router);
  private readonly alertCtrl = inject(AlertController);

  constructor() {
    addIcons({
      accessibilityOutline,
      bugOutline,
      calendarNumberOutline,
      calendarOutline,
      hardwareChipOutline,
      informationCircleOutline,
      listOutline,
      logOutOutline,
      personCircleOutline,
    });
  }

  async ngOnInit(): Promise<void> {
    // Las preferencias de accesibilidad se aplican antes que nada: si se
    // hicieran después de pintar, el usuario que necesita el texto grande
    // vería primero la pantalla pequeña y luego un salto.
    await this.accesibilidad.inicializar();

    this.suscripciones.push(
      this.auth.sesion$.subscribe((sesion) => {
        this.sesion = sesion;
        // Al entrar, se instalan las escuchas de notificaciones una sola vez.
        if (sesion) {
          void this.notificaciones.instalarEscuchas();
        }
      }),
      this.notificaciones.avisos$.subscribe(() => {
        this.avisosSinLeer = this.notificaciones.sinLeer();
      }),
    );
  }

  ngOnDestroy(): void {
    this.suscripciones.forEach((suscripcion) => suscripcion.unsubscribe());
  }

  /**
   * Lleva el foco al contenido principal.
   *
   * Es lo que hace el enlace "Saltar al contenido" (WCAG 2.4.1). Mover el
   * foco y no sólo desplazar la página es la parte importante: si sólo se
   * desplazara, el siguiente tabulador volvería al menú y el enlace no habría
   * servido de nada.
   */
  saltarAlContenido(evento: Event): void {
    evento.preventDefault();
    const contenido = document.getElementById('contenido-principal');
    if (!contenido) {
      return;
    }
    contenido.setAttribute('tabindex', '-1');
    contenido.focus();
    contenido.scrollIntoView({ behavior: 'auto', block: 'start' });
  }

  /**
   * Cierra la sesión tras confirmar.
   *
   * Hay que olvidar **todo** lo que quedó en memoria, no sólo la clave: las
   * tareas, los eventos, el perfil, las credenciales de calendario y la
   * bandeja de avisos. Si algo se quedara, el siguiente usuario que entre en
   * este teléfono vería datos del anterior antes de que se cargue su propia
   * bodega, aunque en disco esté todo bien cifrado.
   */
  async confirmarCierreDeSesion(): Promise<void> {
    const alerta = await this.alertCtrl.create({
      header: 'Cerrar sesión',
      message:
        'Tus eventos y tareas quedan cifrados en este dispositivo. Tendrás que escribir tu contraseña para volver a abrirlos.',
      buttons: [
        { text: 'Cancelar', role: 'cancel' },
        { text: 'Cerrar sesión', role: 'destructive', handler: () => void this.cerrarSesion() },
      ],
    });
    await alerta.present();
  }

  private async cerrarSesion(): Promise<void> {
    this.auth.cerrarSesion();
    this.tareas.olvidar();
    this.eventos.olvidar();
    this.perfil.olvidar();
    this.notificaciones.limpiarAvisos();
    // Las credenciales se olvidan de la memoria, pero no se borran del
    // dispositivo: al volver a entrar, la cuenta de calendario sigue conectada.
    this.calendario.olvidar();
    await this.router.navigateByUrl('/login', { replaceUrl: true });
    this.accesibilidad.anunciar('Sesión cerrada.');
  }
}
