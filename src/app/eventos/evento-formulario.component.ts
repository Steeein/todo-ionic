import { Component, Input, OnInit, inject } from '@angular/core';
import { ModalController, ToastController } from '@ionic/angular/lazy';
import { addIcons } from 'ionicons';
import {
  addOutline,
  cameraOutline,
  closeOutline,
  imagesOutline,
  locationOutline,
  notificationsOutline,
  saveOutline,
  searchOutline,
  trashOutline,
} from 'ionicons/icons';

import { AccesibilidadService } from '../core/accesibilidad.service';
import { DatosEvento, Evento, FotoEvento, LugarEvento } from '../models/evento.model';
import { CamaraService, OrigenFoto } from '../services/camara.service';
import { LugarService, LugarSugerido } from '../services/lugar.service';
import { PerfilService } from '../services/perfil.service';
import { UbicacionService } from '../services/ubicacion.service';

/** Opciones de anticipación que ofrece el formulario. */
export const ANTICIPACIONES = [
  { minutos: 0, texto: 'Al comenzar' },
  { minutos: 10, texto: '10 minutos antes' },
  { minutos: 30, texto: '30 minutos antes' },
  { minutos: 60, texto: '1 hora antes' },
  { minutos: 180, texto: '3 horas antes' },
  { minutos: 1440, texto: '1 día antes' },
  { minutos: 10080, texto: '1 semana antes' },
];

/**
 * Formulario de alta y edición de un evento, dentro de un diálogo modal.
 *
 * ## Por qué un modal y no una página
 *
 * Crear un evento es una tarea corta que interrumpe otra: el usuario está
 * mirando su lista y quiere añadir algo sin perderla de vista. Un modal
 * conserva el contexto detrás, se cierra con el gesto que ya conoce y, en
 * Ionic, atrapa el foco del teclado dentro del diálogo, que es lo correcto
 * para accesibilidad: con una página, quien navega con teclado puede salirse
 * del formulario sin darse cuenta.
 *
 * ## Validación
 *
 * El botón de guardar está deshabilitado mientras el formulario no sea válido
 * **y además** se explica por qué debajo del campo. Deshabilitar sin explicar
 * es el error clásico: el usuario pulsa, no pasa nada y no sabe qué falta.
 * Los mensajes van en una región `aria-live` para que el lector de pantalla
 * los anuncie.
 */
@Component({
  selector: 'app-evento-formulario',
  templateUrl: './evento-formulario.component.html',
  styleUrls: ['./evento-formulario.component.scss'],
  standalone: false,
})
export class EventoFormularioComponent implements OnInit {
  /** Evento a editar. Ausente al crear uno nuevo. */
  @Input() evento: Evento | null = null;

  readonly anticipaciones = ANTICIPACIONES;

  titulo = '';
  descripcion = '';
  inicio = '';
  fin = '';
  todoElDia = false;
  foto: FotoEvento | null = null;
  lugar: LugarEvento | null = null;
  etiquetas: string[] = [];
  asistentes: string[] = [];
  minutosRecordatorio: number[] = [];

  nuevaEtiqueta = '';
  nuevoAsistente = '';

  consultaLugar = '';
  sugerencias: LugarSugerido[] = [];
  buscandoLugar = false;
  buscandoUbicacion = false;
  capturandoFoto = false;

  private readonly modalCtrl = inject(ModalController);
  private readonly toastCtrl = inject(ToastController);
  private readonly camara = inject(CamaraService);
  private readonly ubicacion = inject(UbicacionService);
  private readonly lugares = inject(LugarService);
  private readonly perfil = inject(PerfilService);
  private readonly accesibilidad = inject(AccesibilidadService);

  constructor() {
    addIcons({
      addOutline,
      cameraOutline,
      closeOutline,
      imagesOutline,
      locationOutline,
      notificationsOutline,
      saveOutline,
      searchOutline,
      trashOutline,
    });
  }

  ngOnInit(): void {
    if (this.evento) {
      this.cargarDesde(this.evento);
      return;
    }

    // Un evento nuevo arranca en la próxima hora en punto y dura una hora. Es
    // lo que el usuario acaba escribiendo la mayoría de las veces, así que se
    // le ahorra el trabajo.
    const inicio = new Date();
    inicio.setMinutes(0, 0, 0);
    inicio.setHours(inicio.getHours() + 1);

    this.inicio = this.aLocal(inicio);
    this.fin = this.aLocal(new Date(inicio.getTime() + 3_600_000));
    this.minutosRecordatorio = [...this.perfil.preferencias().minutosPorOmision];
  }

  get editando(): boolean {
    return this.evento !== null;
  }

  /** Motivo por el que el formulario no se puede guardar; vacío si es válido. */
  get problema(): string {
    if (this.titulo.trim().length < 3) {
      return 'El título necesita al menos 3 caracteres.';
    }
    if (!this.inicio) {
      return 'Indica cuándo comienza el evento.';
    }
    if (!this.todoElDia && this.fin && Date.parse(this.fin) <= Date.parse(this.inicio)) {
      return 'El evento no puede terminar antes de comenzar.';
    }
    return '';
  }

  get valido(): boolean {
    return this.problema === '';
  }

  /** Duración legible, para que el usuario confirme lo que está creando. */
  get duracion(): string {
    if (this.todoElDia) {
      return 'Todo el día';
    }
    const minutos = Math.round(
      (Date.parse(this.fin) - Date.parse(this.inicio)) / 60_000,
    );
    if (!Number.isFinite(minutos) || minutos <= 0) {
      return '—';
    }
    if (minutos < 60) {
      return `${minutos} minutos`;
    }
    const horas = Math.floor(minutos / 60);
    const resto = minutos % 60;
    return resto ? `${horas} h ${resto} min` : `${horas} hora${horas === 1 ? '' : 's'}`;
  }

  // --- Lugar --------------------------------------------------------------

  /** Busca el lugar por nombre contra la API externa de geocodificación. */
  async buscarLugar(): Promise<void> {
    if (this.buscandoLugar) {
      return;
    }
    this.buscandoLugar = true;
    try {
      const respuesta = await this.lugares.buscar(this.consultaLugar);
      this.sugerencias = respuesta.datos;
      if (!respuesta.ok) {
        await this.avisar(respuesta.mensaje, 'warning');
      }
      this.accesibilidad.anunciar(`${this.sugerencias.length} lugares encontrados.`);
    } finally {
      this.buscandoLugar = false;
    }
  }

  elegirLugar(sugerido: LugarSugerido): void {
    this.lugar = {
      nombre: sugerido.nombre,
      direccion: sugerido.direccion,
      coordenadas: {
        latitud: sugerido.latitud,
        longitud: sugerido.longitud,
        precisionMetros: 0,
        obtenidaEn: new Date().toISOString(),
      },
      detalle: sugerido.categoria,
    };
    this.sugerencias = [];
    this.consultaLugar = '';
    this.accesibilidad.anunciar(`Lugar seleccionado: ${sugerido.nombre}.`);
  }

  /** Usa el GPS del dispositivo y describe el punto con la API de lugares. */
  async usarMiUbicacion(): Promise<void> {
    if (this.buscandoUbicacion) {
      return;
    }
    this.buscandoUbicacion = true;
    try {
      const resultado = await this.ubicacion.obtenerActual();
      if (!resultado.ok) {
        await this.avisar(resultado.mensaje, 'warning');
        return;
      }

      const coordenadas = resultado.datos;
      // El evento se puede guardar aunque la descripción falle: la ubicación
      // ya es útil por sí sola, y la red puede no estar.
      const descripcion = await this.lugares.describir(coordenadas);

      this.lugar = {
        nombre: descripcion.datos ?? 'Mi ubicación actual',
        direccion: descripcion.datos ?? '',
        coordenadas,
        detalle: descripcion.datos,
      };
      await this.avisar(
        descripcion.ok ? `Ubicación: ${descripcion.datos}` : 'Ubicación registrada.',
        'success',
      );
    } finally {
      this.buscandoUbicacion = false;
    }
  }

  quitarLugar(): void {
    this.lugar = null;
  }

  // --- Foto ---------------------------------------------------------------

  async capturarFoto(origen: OrigenFoto): Promise<void> {
    if (this.capturandoFoto) {
      return;
    }
    this.capturandoFoto = true;
    try {
      const resultado = await this.camara.capturar(origen);
      if (resultado.ok) {
        this.foto = resultado.datos;
        this.accesibilidad.anunciar('Imagen adjuntada al evento.');
      } else if (resultado.motivo !== 'cancelado') {
        await this.avisar(resultado.mensaje, 'warning');
      }
    } finally {
      this.capturandoFoto = false;
    }
  }

  quitarFoto(): void {
    this.foto = null;
  }

  // --- Etiquetas y asistentes ---------------------------------------------

  agregarEtiqueta(): void {
    const etiqueta = this.nuevaEtiqueta.trim();
    if (!etiqueta || this.etiquetas.includes(etiqueta)) {
      this.nuevaEtiqueta = '';
      return;
    }
    this.etiquetas = [...this.etiquetas, etiqueta].slice(0, 6);
    this.nuevaEtiqueta = '';
  }

  quitarEtiqueta(etiqueta: string): void {
    this.etiquetas = this.etiquetas.filter((item) => item !== etiqueta);
  }

  agregarAsistente(): void {
    const correo = this.nuevoAsistente.trim().toLowerCase();
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(correo)) {
      void this.avisar('Escribe un correo válido.', 'warning');
      return;
    }
    if (!this.asistentes.includes(correo)) {
      this.asistentes = [...this.asistentes, correo];
    }
    this.nuevoAsistente = '';
  }

  quitarAsistente(correo: string): void {
    this.asistentes = this.asistentes.filter((item) => item !== correo);
  }

  // --- Cierre -------------------------------------------------------------

  /** Devuelve los datos al llamador y cierra el diálogo. */
  async guardar(): Promise<void> {
    if (!this.valido) {
      this.accesibilidad.anunciar(this.problema, true);
      return;
    }

    const datos: DatosEvento = {
      titulo: this.titulo,
      descripcion: this.descripcion,
      inicio: new Date(this.inicio).toISOString(),
      fin: this.todoElDia
        ? this.finDeDia(this.inicio)
        : new Date(this.fin).toISOString(),
      todoElDia: this.todoElDia,
      lugar: this.lugar,
      foto: this.foto,
      asistentes: this.asistentes,
      etiquetas: this.etiquetas,
      minutosRecordatorio: [...this.minutosRecordatorio].sort((a, b) => b - a),
    };

    await this.modalCtrl.dismiss(datos, 'guardar');
  }

  async cancelar(): Promise<void> {
    await this.modalCtrl.dismiss(null, 'cancelar');
  }

  // --- Internos -----------------------------------------------------------

  private cargarDesde(evento: Evento): void {
    this.titulo = evento.titulo;
    this.descripcion = evento.descripcion;
    this.inicio = this.aLocal(new Date(evento.inicio));
    this.fin = this.aLocal(new Date(evento.fin));
    this.todoElDia = evento.todoElDia;
    this.foto = evento.foto;
    this.lugar = evento.lugar;
    this.etiquetas = [...evento.etiquetas];
    this.asistentes = [...evento.asistentes];
    this.minutosRecordatorio = evento.recordatorios.map((item) => item.minutosAntes);
  }

  /**
   * `ion-datetime` trabaja con texto sin zona horaria (`2026-03-15T19:00`).
   * Convertir con `toISOString()` daría UTC y el usuario vería su evento
   * desplazado tantas horas como tenga de desfase su país.
   */
  private aLocal(fecha: Date): string {
    const dos = (valor: number) => String(valor).padStart(2, '0');
    return (
      `${fecha.getFullYear()}-${dos(fecha.getMonth() + 1)}-${dos(fecha.getDate())}` +
      `T${dos(fecha.getHours())}:${dos(fecha.getMinutes())}`
    );
  }

  private finDeDia(inicioLocal: string): string {
    const fecha = new Date(inicioLocal);
    fecha.setHours(23, 59, 0, 0);
    return fecha.toISOString();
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
