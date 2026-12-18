import { ChangeDetectorRef, Component, OnDestroy, OnInit, inject } from '@angular/core';
import {
  ActionSheetController,
  AlertController,
  ModalController,
  ToastController,
} from '@ionic/angular/lazy';
import { addIcons } from 'ionicons';
import {
  alarmOutline,
  calendarNumberOutline,
  calendarOutline,
  checkmarkCircleOutline,
  cloudOfflineOutline,
  cloudUploadOutline,
  closeCircleOutline,
  createOutline,
  ellipsisHorizontalOutline,
  locationOutline,
  logoFacebook,
  logoTwitter,
  logoWhatsapp,
  mailOutline,
  notificationsOutline,
  paperPlaneOutline,
  peopleOutline,
  shareSocialOutline,
  sparklesOutline,
  trashOutline,
} from 'ionicons/icons';
import { Subscription } from 'rxjs';

import { AccesibilidadService } from '../core/accesibilidad.service';
import { DatosEvento, Evento, FiltroEventos, ResumenEventos } from '../models/evento.model';
import { CompartirService, REDES, RedSocial } from '../services/compartir.service';
import { EventoService } from '../services/evento.service';
import { EventoSugerido, LugarService } from '../services/lugar.service';
import { NotificacionesService } from '../services/notificaciones.service';
import { EstadoConexion, SincronizacionService } from '../services/sincronizacion.service';
import { EventoFormularioComponent } from './evento-formulario.component';

/**
 * Pantalla principal: la agenda de eventos.
 *
 * ## Decisiones de interfaz
 *
 * - **El filtro es un `ion-segment` y no un menú desplegable.** Los cuatro
 *   estados caben en la pantalla, y un segmento muestra dónde está el usuario
 *   sin que tenga que abrir nada. Un desplegable esconde la información que
 *   más se consulta.
 * - **La acción principal es un botón flotante.** Crear un evento es lo que
 *   más se hace en esta pantalla; el botón queda al alcance del pulgar y no se
 *   pierde al desplazarse por una lista larga.
 * - **Las acciones secundarias viven en una hoja de acciones.** Compartir,
 *   recordar, cancelar y eliminar son cinco; ponerlas todas en la tarjeta la
 *   llenaría de iconos sin etiqueta, que es exactamente lo que hace una lista
 *   ilegible en un teléfono.
 * - **Cada estado lleva icono y texto además de color.** Quien no distingue
 *   el verde del rojo tiene que poder leer "sincronizado" y "cancelado".
 *
 * Cada operación que cambia algo llama a `AccesibilidadService.anunciar()`.
 * Los avisos visuales de Ionic son invisibles para un lector de pantalla; sin
 * el anuncio, quien no ve la pantalla no se entera de que su evento se guardó.
 */
@Component({
  selector: 'app-eventos',
  templateUrl: './eventos.page.html',
  styleUrls: ['./eventos.page.scss'],
  standalone: false,
})
export class EventosPage implements OnInit, OnDestroy {
  readonly redes = REDES;

  eventos: Evento[] = [];
  filtro: FiltroEventos = 'proximos';
  busqueda = '';

  resumen: ResumenEventos = {
    total: 0,
    proximos: 0,
    hoy: 0,
    pendientesDeSincronizar: 0,
    conRecordatorio: 0,
  };

  conexion: EstadoConexion = { enLinea: true, tipo: 'desconocido' };
  avisosSinLeer = 0;

  /** Sugerencias por evento, calculadas al abrir su menú. */
  similares: EventoSugerido[] = [];

  trabajando = false;

  private suscripciones: Subscription[] = [];

  private readonly eventoService = inject(EventoService);
  private readonly notificaciones = inject(NotificacionesService);
  private readonly compartirService = inject(CompartirService);
  private readonly lugares = inject(LugarService);
  private readonly sincronizacion = inject(SincronizacionService);
  private readonly accesibilidad = inject(AccesibilidadService);
  private readonly modalCtrl = inject(ModalController);
  private readonly alertCtrl = inject(AlertController);
  private readonly toastCtrl = inject(ToastController);
  private readonly actionSheetCtrl = inject(ActionSheetController);
  private readonly cdr = inject(ChangeDetectorRef);

  constructor() {
    addIcons({
      alarmOutline,
      calendarNumberOutline,
      calendarOutline,
      checkmarkCircleOutline,
      cloudOfflineOutline,
      cloudUploadOutline,
      closeCircleOutline,
      createOutline,
      ellipsisHorizontalOutline,
      locationOutline,
      logoFacebook,
      logoTwitter,
      logoWhatsapp,
      mailOutline,
      notificationsOutline,
      paperPlaneOutline,
      peopleOutline,
      shareSocialOutline,
      sparklesOutline,
      trashOutline,
    });
  }

  async ngOnInit(): Promise<void> {
    this.suscripciones.push(
      this.eventoService.eventos$.subscribe((eventos) => {
        this.eventos = eventos;
        this.resumen = this.eventoService.resumen();
        this.cdr.markForCheck();
      }),
      this.notificaciones.avisos$.subscribe(() => {
        this.avisosSinLeer = this.notificaciones.sinLeer();
        this.cdr.markForCheck();
      }),
    );

    await this.eventoService.inicializar();
    await this.notificaciones.instalarEscuchas();
    this.conexion = await this.sincronizacion.estadoConexion();
    this.cdr.markForCheck();
  }

  ngOnDestroy(): void {
    this.suscripciones.forEach((suscripcion) => suscripcion.unsubscribe());
  }

  /** Lista que se pinta: filtrada por segmento y por la búsqueda. */
  get visibles(): Evento[] {
    return this.eventoService.filtrar(this.filtro, this.busqueda);
  }

  cambiarFiltro(valor: unknown): void {
    this.filtro = (valor as FiltroEventos) ?? 'proximos';
    this.accesibilidad.anunciar(`${this.visibles.length} eventos en ${this.filtro}.`);
  }

  /** Recarga tirando hacia abajo. */
  async refrescar(evento: CustomEvent): Promise<void> {
    this.conexion = await this.sincronizacion.estadoConexion();
    await this.eventoService.reprogramarTodos();
    (evento.target as HTMLIonRefresherElement | null)?.complete();
    this.cdr.markForCheck();
  }

  // --- Alta y edición -----------------------------------------------------

  async nuevoEvento(): Promise<void> {
    const datos = await this.abrirFormulario(null);
    if (!datos) {
      return;
    }
    const creado = await this.eventoService.agregar(datos);
    await this.avisar(
      creado.recordatorios.length
        ? `Evento guardado con ${creado.recordatorios.length} recordatorio(s).`
        : 'Evento guardado en el dispositivo.',
      'success',
    );
  }

  async editar(evento: Evento): Promise<void> {
    const datos = await this.abrirFormulario(evento);
    if (!datos) {
      return;
    }
    await this.eventoService.actualizar(evento.id, datos);
    await this.avisar('Evento actualizado.', 'success');
  }

  async alternarAsistencia(evento: Evento): Promise<void> {
    await this.eventoService.alternarAsistencia(evento.id);
    const actualizado = this.eventoService.buscar(evento.id);
    await this.avisar(
      actualizado?.asistire
        ? `Confirmaste tu asistencia a ${evento.titulo}.`
        : `Ya no asistirás a ${evento.titulo}.`,
      'medium',
    );
  }

  // --- Acciones secundarias -----------------------------------------------

  /** Hoja de acciones de un evento. */
  async abrirAcciones(evento: Evento): Promise<void> {
    this.similares = this.lugares.recomendarSimilares(evento, this.eventos);

    const hoja = await this.actionSheetCtrl.create({
      header: evento.titulo,
      buttons: [
        {
          text: 'Editar',
          icon: 'create-outline',
          handler: () => void this.editar(evento),
        },
        {
          text: 'Compartir',
          icon: 'share-social-outline',
          handler: () => void this.compartir(evento),
        },
        {
          text: 'Cambiar recordatorios',
          icon: 'alarm-outline',
          handler: () => void this.elegirRecordatorios(evento),
        },
        ...(this.similares.length
          ? [
              {
                text: `Ver ${this.similares.length} evento(s) parecido(s)`,
                icon: 'sparkles-outline',
                handler: () => void this.mostrarSimilares(evento),
              },
            ]
          : []),
        ...(evento.estado === 'cancelado'
          ? []
          : [
              {
                text: 'Cancelar el evento',
                icon: 'close-circle-outline',
                handler: () => void this.confirmarCancelacion(evento),
              },
            ]),
        {
          text: 'Eliminar',
          icon: 'trash-outline',
          role: 'destructive',
          handler: () => void this.confirmarEliminacion(evento),
        },
        { text: 'Cerrar', role: 'cancel' },
      ],
    });
    await hoja.present();
  }

  /** Abre la hoja del sistema; si no hay, ofrece las redes una a una. */
  async compartir(evento: Evento): Promise<void> {
    if (this.compartirService.hojaDisponible()) {
      const resultado = await this.compartirService.compartir(evento);
      if (resultado.via !== 'ninguna') {
        await this.avisar(resultado.mensaje, resultado.ok ? 'success' : 'medium');
        return;
      }
    }

    const hoja = await this.actionSheetCtrl.create({
      header: 'Compartir en',
      buttons: [
        ...this.redes.map((red) => ({
          text: red.nombre,
          icon: red.icono,
          handler: () => void this.compartirEn(red.id, evento),
        })),
        {
          text: 'Copiar el texto',
          icon: 'ellipsis-horizontal-outline',
          handler: () => void this.copiar(evento),
        },
        { text: 'Cerrar', role: 'cancel' },
      ],
    });
    await hoja.present();
  }

  async compartirEn(red: RedSocial, evento: Evento): Promise<void> {
    const resultado = await this.compartirService.compartirEn(red, evento);
    await this.avisar(resultado.mensaje, resultado.ok ? 'success' : 'warning');
  }

  async copiar(evento: Evento): Promise<void> {
    const resultado = await this.compartirService.copiar(
      this.compartirService.textoDe(evento),
    );
    await this.avisar(resultado.mensaje, resultado.ok ? 'success' : 'warning');
  }

  /** Permite cambiar las anticipaciones de un evento ya creado. */
  async elegirRecordatorios(evento: Evento): Promise<void> {
    const actuales = evento.recordatorios.map((item) => item.minutosAntes);
    const opciones = [0, 10, 30, 60, 180, 1440, 10080];

    const alerta = await this.alertCtrl.create({
      header: 'Recordarme',
      subHeader: evento.titulo,
      inputs: opciones.map((minutos) => ({
        type: 'checkbox' as const,
        label: this.textoAnticipacion(minutos),
        value: minutos,
        checked: actuales.includes(minutos),
      })),
      buttons: [
        { text: 'Cancelar', role: 'cancel' },
        {
          text: 'Guardar',
          handler: (seleccion: number[]) => void this.guardarRecordatorios(evento, seleccion),
        },
      ],
    });
    await alerta.present();
  }

  /** Muestra las sugerencias calculadas en el dispositivo. */
  async mostrarSimilares(evento: Evento): Promise<void> {
    const sugeridos = this.lugares.recomendarSimilares(evento, this.eventos);
    if (!sugeridos.length) {
      await this.avisar('No encontramos eventos parecidos en tu agenda.', 'medium');
      return;
    }

    const alerta = await this.alertCtrl.create({
      header: 'Eventos parecidos',
      subHeader: `Porque se parecen a "${evento.titulo}"`,
      message: sugeridos
        .map((sugerido) => `• ${sugerido.evento.titulo} — ${sugerido.motivo}`)
        .join('\n'),
      buttons: ['Cerrar'],
    });
    await alerta.present();
  }

  async confirmarCancelacion(evento: Evento): Promise<void> {
    const alerta = await this.alertCtrl.create({
      header: 'Cancelar el evento',
      message: `"${evento.titulo}" quedará marcado como cancelado y se borrarán sus recordatorios. El evento no se elimina.`,
      inputs: [
        {
          name: 'motivo',
          type: 'text',
          placeholder: 'Motivo (opcional)',
          attributes: { maxlength: 80, 'aria-label': 'Motivo de la cancelación' },
        },
      ],
      buttons: [
        { text: 'No cancelar', role: 'cancel' },
        {
          text: 'Cancelar el evento',
          role: 'destructive',
          handler: (datos: { motivo?: string }) =>
            void this.cancelar(evento, datos?.motivo ?? ''),
        },
      ],
    });
    await alerta.present();
  }

  async confirmarEliminacion(evento: Evento): Promise<void> {
    const alerta = await this.alertCtrl.create({
      header: 'Eliminar el evento',
      message: `Se eliminará "${evento.titulo}" de este dispositivo junto con sus recordatorios. Esta acción no se puede deshacer.`,
      buttons: [
        { text: 'Conservar', role: 'cancel' },
        {
          text: 'Eliminar',
          role: 'destructive',
          handler: () => void this.eliminar(evento),
        },
      ],
    });
    await alerta.present();
  }

  // --- Presentación -------------------------------------------------------

  /** Texto e icono del distintivo de estado. */
  insigniaEstado(evento: Evento): { texto: string; color: string; icono: string } {
    switch (evento.estado) {
      case 'cancelado':
        return { texto: 'cancelado', color: 'danger', icono: 'close-circle-outline' };
      case 'en-curso':
        return { texto: 'en curso', color: 'secondary', icono: 'alarm-outline' };
      case 'finalizado':
        return { texto: 'finalizado', color: 'medium', icono: 'checkmark-circle-outline' };
      default:
        return { texto: 'programado', color: 'primary', icono: 'calendar-outline' };
    }
  }

  /** Texto e icono del distintivo de sincronización. */
  insigniaSync(evento: Evento): { texto: string; color: string; icono: string } {
    switch (evento.estadoSync) {
      case 'sincronizado':
        return { texto: 'en el calendario', color: 'success', icono: 'cloud-upload-outline' };
      case 'importado':
        return { texto: `de ${evento.origen}`, color: 'tertiary', icono: 'calendar-number-outline' };
      default:
        return { texto: 'sólo en el teléfono', color: 'warning', icono: 'cloud-offline-outline' };
    }
  }

  /** Fecha del evento en palabras, con "hoy" y "mañana" cuando aplica. */
  cuando(evento: Evento): string {
    const inicio = new Date(evento.inicio);
    const hoy = new Date();
    const manana = new Date(hoy.getTime() + 86_400_000);

    const mismoDia = (a: Date, b: Date): boolean =>
      a.getFullYear() === b.getFullYear() &&
      a.getMonth() === b.getMonth() &&
      a.getDate() === b.getDate();

    const hora = evento.todoElDia
      ? 'todo el día'
      : inicio.toLocaleTimeString('es-CL', { hour: '2-digit', minute: '2-digit' });

    if (mismoDia(inicio, hoy)) {
      return `Hoy · ${hora}`;
    }
    if (mismoDia(inicio, manana)) {
      return `Mañana · ${hora}`;
    }

    return `${inicio.toLocaleDateString('es-CL', {
      weekday: 'short',
      day: 'numeric',
      month: 'short',
    })} · ${hora}`;
  }

  /** Cuánto falta, en palabras. Vacío si el evento ya pasó. */
  cuantoFalta(evento: Evento): string {
    const minutos = Math.round((Date.parse(evento.inicio) - Date.now()) / 60_000);
    if (minutos <= 0) {
      return '';
    }
    if (minutos < 60) {
      return `en ${minutos} min`;
    }
    const horas = Math.round(minutos / 60);
    if (horas < 24) {
      return `en ${horas} h`;
    }
    const dias = Math.round(horas / 24);
    return `en ${dias} día${dias === 1 ? '' : 's'}`;
  }

  textoAnticipacion(minutos: number): string {
    if (minutos === 0) {
      return 'Al comenzar';
    }
    if (minutos < 60) {
      return `${minutos} minutos antes`;
    }
    if (minutos < 1440) {
      const horas = minutos / 60;
      return `${horas} hora${horas === 1 ? '' : 's'} antes`;
    }
    const dias = minutos / 1440;
    return `${dias} día${dias === 1 ? '' : 's'} antes`;
  }

  /** Descripción completa de la tarjeta para los lectores de pantalla. */
  resumenAccesible(evento: Evento): string {
    const partes = [evento.titulo, this.cuando(evento), this.insigniaEstado(evento).texto];
    if (evento.lugar?.nombre) {
      partes.push(`en ${evento.lugar.nombre}`);
    }
    if (evento.recordatorios.length) {
      partes.push(`${evento.recordatorios.length} recordatorio(s)`);
    }
    return partes.join(', ');
  }

  enlaceMapa(evento: Evento): string | null {
    const punto = evento.lugar?.coordenadas;
    if (!punto) {
      return null;
    }
    return `https://www.openstreetmap.org/?mlat=${punto.latitud}&mlon=${punto.longitud}#map=17/${punto.latitud}/${punto.longitud}`;
  }

  // --- Internos -----------------------------------------------------------

  private async abrirFormulario(evento: Evento | null): Promise<DatosEvento | null> {
    const modal = await this.modalCtrl.create({
      component: EventoFormularioComponent,
      componentProps: { evento },
    });
    await modal.present();

    const { data, role } = await modal.onWillDismiss<DatosEvento>();
    return role === 'guardar' && data ? data : null;
  }

  private async guardarRecordatorios(evento: Evento, minutos: number[]): Promise<void> {
    const actualizado = await this.eventoService.cambiarRecordatorios(evento.id, minutos ?? []);
    await this.avisar(
      actualizado?.recordatorios.length
        ? `Quedaron ${actualizado.recordatorios.length} recordatorio(s) activo(s).`
        : 'El evento quedó sin recordatorios.',
      'success',
    );
  }

  private async cancelar(evento: Evento, motivo: string): Promise<void> {
    await this.eventoService.cancelar(evento.id, motivo);
    await this.avisar(`"${evento.titulo}" quedó cancelado.`, 'warning');
  }

  private async eliminar(evento: Evento): Promise<void> {
    await this.eventoService.eliminar(evento.id);
    await this.avisar('Evento eliminado.', 'medium');
  }

  private async avisar(mensaje: string, color: string): Promise<void> {
    const toast = await this.toastCtrl.create({
      message: mensaje,
      duration: 2600,
      color,
      position: 'bottom',
    });
    await toast.present();
    // El toast es visual; el anuncio es lo que llega a un lector de pantalla.
    this.accesibilidad.anunciar(mensaje, color === 'danger');
    this.cdr.markForCheck();
  }
}
