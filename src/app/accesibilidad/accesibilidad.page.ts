import { ChangeDetectorRef, Component, OnDestroy, OnInit, inject } from '@angular/core';
import { ToastController } from '@ionic/angular/lazy';
import { addIcons } from 'ionicons';
import {
  accessibilityOutline,
  alertCircleOutline,
  checkmarkCircleOutline,
  clipboardOutline,
  contrastOutline,
  linkOutline,
  playOutline,
  refreshOutline,
  removeCircleOutline,
  textOutline,
  volumeHighOutline,
} from 'ionicons/icons';
import { Subscription } from 'rxjs';

import { AccesibilidadService } from '../core/accesibilidad.service';
import {
  ComprobacionAccesibilidad,
  InformeAccesibilidad,
  PreferenciasAccesibilidad,
} from '../models/accesibilidad.model';
import {
  AuditoriaAccesibilidadService,
  razonDeContraste,
} from '../services/auditoria-accesibilidad.service';
import { CompartirService } from '../services/compartir.service';

/**
 * Pares de color del tema que la auditoría verifica contra WCAG 1.4.3.
 * Están aquí, y no en la hoja de estilos, para que las pruebas puedan
 * recalcular las razones de contraste sin leer CSS.
 */
export const PARES_DE_COLOR = [
  { nombre: 'Texto principal sobre el fondo', frente: '#1b1b2a', fondo: '#f6f6fb', minimo: 4.5 },
  { nombre: 'Texto de apoyo sobre el fondo', frente: '#52525b', fondo: '#f6f6fb', minimo: 4.5 },
  { nombre: 'Blanco sobre el color de marca', frente: '#ffffff', fondo: '#4338ca', minimo: 4.5 },
  { nombre: 'Blanco sobre el color de éxito', frente: '#ffffff', fondo: '#15803d', minimo: 4.5 },
  { nombre: 'Blanco sobre el color de aviso', frente: '#ffffff', fondo: '#a16207', minimo: 4.5 },
  { nombre: 'Blanco sobre el color de peligro', frente: '#ffffff', fondo: '#b91c1c', minimo: 4.5 },
  { nombre: 'Blanco sobre el color secundario', frente: '#ffffff', fondo: '#0f766e', minimo: 4.5 },
  { nombre: 'Blanco sobre el color terciario', frente: '#ffffff', fondo: '#7c3aed', minimo: 4.5 },
];

/**
 * Pantalla de accesibilidad: ajustes del usuario y auditoría WCAG.
 *
 * Responde a los dos encargos del enunciado en un solo lugar, y no por
 * comodidad: quien cambia un ajuste puede comprobar en el acto que la
 * aplicación sigue cumpliendo, y quien ejecuta la auditoría ve el efecto de
 * sus propios ajustes sobre el resultado.
 *
 * Los controles se aplican **mientras se mueven**, antes de guardar. En
 * accesibilidad eso no es un lujo: alguien que sube el tamaño del texto
 * necesita ver si le sirve sin pulsar un botón que quizá ya no alcance a leer.
 */
@Component({
  selector: 'app-accesibilidad',
  templateUrl: './accesibilidad.page.html',
  styleUrls: ['./accesibilidad.page.scss'],
  standalone: false,
})
export class AccesibilidadPage implements OnInit, OnDestroy {
  readonly paresDeColor = PARES_DE_COLOR;

  preferencias: PreferenciasAccesibilidad | null = null;
  informe: InformeAccesibilidad | null = null;
  auditando = false;

  private suscripcion?: Subscription;

  private readonly accesibilidad = inject(AccesibilidadService);
  private readonly auditoria = inject(AuditoriaAccesibilidadService);
  private readonly compartir = inject(CompartirService);
  private readonly toastCtrl = inject(ToastController);
  private readonly cdr = inject(ChangeDetectorRef);

  constructor() {
    addIcons({
      accessibilityOutline,
      alertCircleOutline,
      checkmarkCircleOutline,
      clipboardOutline,
      contrastOutline,
      linkOutline,
      playOutline,
      refreshOutline,
      removeCircleOutline,
      textOutline,
      volumeHighOutline,
    });
  }

  async ngOnInit(): Promise<void> {
    // Igual que en la pantalla de calendarios: se cierra la anterior antes de
    // abrir otra, para que una segunda llamada no deje viva la primera.
    this.suscripcion?.unsubscribe();
    this.suscripcion = this.accesibilidad.preferencias$.subscribe((preferencias) => {
      this.preferencias = { ...preferencias };
      this.cdr.markForCheck();
    });
    await this.accesibilidad.inicializar();
    this.cdr.markForCheck();
  }

  ngOnDestroy(): void {
    this.suscripcion?.unsubscribe();
  }

  // --- Ajustes ------------------------------------------------------------

  /** Aplica la escala sin guardarla todavía: es la vista previa en vivo. */
  previsualizarEscala(valor: unknown): void {
    if (!this.preferencias) {
      return;
    }
    const escala = Number(valor);
    if (!Number.isFinite(escala)) {
      return;
    }
    this.preferencias = { ...this.preferencias, escalaTexto: escala };
    this.accesibilidad.aplicar(this.preferencias);
  }

  /** Guarda la escala cuando el usuario suelta el control. */
  async confirmarEscala(valor: unknown): Promise<void> {
    const escala = Number(valor);
    if (!Number.isFinite(escala)) {
      return;
    }
    await this.accesibilidad.guardar({ escalaTexto: escala });
    await this.avisar(`Tamaño del texto al ${Math.round(escala * 100)} %.`);
  }

  async cambiar<K extends keyof PreferenciasAccesibilidad>(
    campo: K,
    valor: PreferenciasAccesibilidad[K],
  ): Promise<void> {
    await this.accesibilidad.guardar({ [campo]: valor } as Partial<PreferenciasAccesibilidad>);
    await this.avisar('Ajuste aplicado.');
  }

  async restablecer(): Promise<void> {
    await this.accesibilidad.restablecer();
    await this.avisar('Se restablecieron los ajustes de accesibilidad.');
  }

  /** Comprueba que los anuncios llegan al lector de pantalla. */
  async probarAnuncio(): Promise<void> {
    this.accesibilidad.anunciar(
      'Prueba de anuncio: si usas un lector de pantalla, acabas de escuchar esta frase.',
    );
    await this.avisar('Anuncio enviado a la región de estado.');
  }

  get porcentajeEscala(): number {
    return Math.round((this.preferencias?.escalaTexto ?? 1) * 100);
  }

  // --- Auditoría ----------------------------------------------------------

  /**
   * Ejecuta la auditoría sobre el documento completo.
   *
   * Se analiza todo el documento y no sólo esta pantalla a propósito: el menú
   * lateral, la barra superior y el enlace de salto están fuera de la página
   * actual, y son justamente piezas que se repiten en todas.
   */
  async auditar(): Promise<void> {
    if (this.auditando) {
      return;
    }
    this.auditando = true;
    this.cdr.markForCheck();

    try {
      // Un respiro para que Angular termine de pintar antes de medir.
      await new Promise((resolver) => setTimeout(resolver, 60));
      this.informe = this.auditoria.ejecutar(document, 'Accesibilidad');
      await this.avisar(
        `Auditoría terminada: ${this.informe.cumplimiento} % de cumplimiento, ${this.informe.fallidas} fallo(s).`,
      );
    } finally {
      this.auditando = false;
      this.cdr.markForCheck();
    }
  }

  /** Copia el informe al portapapeles para pegarlo en la documentación. */
  async copiarInforme(): Promise<void> {
    if (!this.informe) {
      return;
    }
    const texto = [
      this.auditoria.exportar(this.informe),
      '',
      'Contraste de la paleta:',
      ...this.paresDeColor.map(
        (par) => `  ${par.nombre}: ${this.contraste(par)}:1 (mínimo ${par.minimo}:1)`,
      ),
    ].join('\n');

    const resultado = await this.compartir.copiar(texto);
    await this.avisar(resultado.mensaje);
  }

  /** Razón de contraste de un par del tema. */
  contraste(par: { frente: string; fondo: string }): number {
    return razonDeContraste(par.frente, par.fondo) ?? 0;
  }

  cumple(par: { frente: string; fondo: string; minimo: number }): boolean {
    return this.contraste(par) >= par.minimo;
  }

  colorDe(comprobacion: ComprobacionAccesibilidad): string {
    switch (comprobacion.estado) {
      case 'aprobada':
        return 'success';
      case 'fallida':
        return 'danger';
      default:
        return 'medium';
    }
  }

  iconoDe(comprobacion: ComprobacionAccesibilidad): string {
    switch (comprobacion.estado) {
      case 'aprobada':
        return 'checkmark-circle-outline';
      case 'fallida':
        return 'alert-circle-outline';
      default:
        return 'remove-circle-outline';
    }
  }

  private async avisar(mensaje: string): Promise<void> {
    const toast = await this.toastCtrl.create({
      message: mensaje,
      duration: 2400,
      position: 'bottom',
    });
    await toast.present();
    this.accesibilidad.anunciar(mensaje);
  }
}
