import { ChangeDetectorRef, Component, OnDestroy, OnInit, inject } from '@angular/core';
import { Capacitor } from '@capacitor/core';
import { ToastController } from '@ionic/angular/lazy';
import { addIcons } from 'ionicons';
import {
  alertCircleOutline,
  bugOutline,
  cloudOfflineOutline,
  cloudOutline,
  copyOutline,
  refreshOutline,
  shieldCheckmarkOutline,
  speedometerOutline,
  trashBinOutline,
} from 'ionicons/icons';
import { Subscription } from 'rxjs';

import { EntradaRegistro, NivelRegistro, RegistroService } from '../core/registro.service';
import { MuestraMemoria, RendimientoService, ResumenMedicion } from '../core/rendimiento.service';
import { AuditoriaService, InformeAuditoria } from '../services/auditoria.service';
import { EstadoConexion, SincronizacionService } from '../services/sincronizacion.service';

/**
 * Pantalla de diagnóstico: el panel de depuración dentro de la propia
 * aplicación.
 *
 * Existe porque en un emulador o en un teléfono de prueba no siempre hay un
 * depurador conectado, y porque hay comportamientos (permisos, red lenta,
 * memoria) que sólo aparecen en el dispositivo. Reúne en un solo lugar las
 * cuatro fuentes que se consultan al depurar:
 *
 *  - el registro estructurado, filtrable por nivel;
 *  - las mediciones de rendimiento con su percentil 95 y su umbral;
 *  - el uso de memoria del WebView;
 *  - el resultado de la auditoría de seguridad.
 *
 * Todo lo que muestra se puede copiar como texto, que es la forma práctica de
 * adjuntar evidencia a un informe de error.
 */
@Component({
  selector: 'app-diagnostico',
  templateUrl: 'diagnostico.page.html',
  styleUrls: ['diagnostico.page.scss'],
  standalone: false,
})
export class DiagnosticoPage implements OnInit, OnDestroy {
  entradas: EntradaRegistro[] = [];
  nivelFiltro: NivelRegistro = 'debug';
  conteo: Record<NivelRegistro, number> = { debug: 0, info: 0, aviso: 0, error: 0 };

  mediciones: ResumenMedicion[] = [];
  memoria: MuestraMemoria | null = null;
  conexion: EstadoConexion = { enLinea: true, tipo: 'desconocido' };

  informe: InformeAuditoria | null = null;
  auditando = false;

  plataforma = Capacitor.getPlatform();
  esNativo = Capacitor.isNativePlatform();

  private suscripcion?: Subscription;

  private readonly registro = inject(RegistroService);
  private readonly rendimiento = inject(RendimientoService);
  private readonly auditoria = inject(AuditoriaService);
  private readonly sincronizacion = inject(SincronizacionService);
  private readonly toastCtrl = inject(ToastController);
  private readonly cdr = inject(ChangeDetectorRef);

  constructor() {
    addIcons({
      alertCircleOutline,
      bugOutline,
      cloudOfflineOutline,
      cloudOutline,
      copyOutline,
      refreshOutline,
      shieldCheckmarkOutline,
      speedometerOutline,
      trashBinOutline,
    });
  }

  async ngOnInit(): Promise<void> {
    this.suscripcion = this.registro.entradas$.subscribe(() => {
      this.refrescarRegistro();
      this.cdr.markForCheck();
    });
    await this.refrescar();
  }

  ngOnDestroy(): void {
    this.suscripcion?.unsubscribe();
  }

  get entradasFiltradas(): EntradaRegistro[] {
    return [...this.registro.filtrar(this.nivelFiltro)].reverse();
  }

  /** Relee todas las fuentes de diagnóstico. */
  async refrescar(): Promise<void> {
    this.refrescarRegistro();
    this.mediciones = this.rendimiento.resumirTodo();
    this.memoria = this.rendimiento.muestrearMemoria();
    this.conexion = await this.sincronizacion.estadoConexion();
    this.cdr.markForCheck();
  }

  async ejecutarAuditoria(): Promise<void> {
    this.auditando = true;
    this.cdr.markForCheck();
    try {
      this.informe = await this.auditoria.ejecutar();
      await this.avisar(
        `Auditoría completada: ${this.informe.puntaje}% de controles aprobados.`,
        this.informe.hallazgosCriticos.length ? 'warning' : 'success',
      );
    } finally {
      this.auditando = false;
      await this.refrescar();
    }
  }

  limpiarRegistro(): void {
    this.registro.limpiar();
    this.refrescarRegistro();
  }

  /**
   * Provoca un error no controlado para comprobar que el registro global lo
   * captura.
   *
   * Se emite el mismo evento `unhandledrejection` que dispara el navegador
   * cuando una promesa se rechaza sin manejador, en lugar de dejar una promesa
   * rechazada suelta. Así se recorre exactamente el gancho de producción
   * (`RegistroService.capturarErroresGlobales`) sin dejar un rechazo sin dueño
   * que el motor de pruebas cuente como fallo del proceso.
   */
  provocarErrorDePrueba(): void {
    this.registro.debug('Diagnostico', 'Se provocará un rechazo de promesa de prueba');
    const fallo = new Error('Error de prueba lanzado desde la pantalla de diagnóstico');
    const evento = Object.assign(new Event('unhandledrejection'), { reason: fallo });
    window.dispatchEvent(evento);
    this.refrescarRegistro();
  }

  async copiarRegistro(): Promise<void> {
    await this.copiar(this.registro.exportar(), 'Registro copiado al portapapeles.');
  }

  async copiarAuditoria(): Promise<void> {
    if (!this.informe) {
      return;
    }
    await this.copiar(this.auditoria.exportar(this.informe), 'Informe copiado al portapapeles.');
  }

  colorDeNivel(nivel: NivelRegistro): string {
    return { debug: 'medium', info: 'primary', aviso: 'warning', error: 'danger' }[nivel];
  }

  colorDeControl(estado: string): string {
    return { aprobado: 'success', fallido: 'danger', 'no-aplicable': 'medium' }[estado] ?? 'medium';
  }

  private refrescarRegistro(): void {
    this.entradas = this.registro.listar();
    this.conteo = this.registro.contarPorNivel();
  }

  private async copiar(texto: string, confirmacion: string): Promise<void> {
    try {
      await navigator.clipboard.writeText(texto);
      await this.avisar(confirmacion, 'success');
    } catch {
      await this.avisar('El dispositivo no permitió usar el portapapeles.', 'warning');
    }
  }

  private async avisar(mensaje: string, color: string): Promise<void> {
    const toast = await this.toastCtrl.create({
      message: mensaje,
      duration: 2400,
      color,
      position: 'bottom',
    });
    await toast.present();
  }
}
