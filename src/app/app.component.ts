import { Component, OnDestroy, OnInit, inject } from '@angular/core';
import { Router } from '@angular/router';
import { AlertController } from '@ionic/angular';
import { addIcons } from 'ionicons';
import {
  bugOutline,
  hardwareChipOutline,
  informationCircleOutline,
  listOutline,
  logOutOutline,
} from 'ionicons/icons';
import { Subscription } from 'rxjs';

import { AuthService } from './core/auth.service';
import { SesionUsuario } from './models/usuario.model';
import { TareaService } from './services/tarea.service';

@Component({
  selector: 'app-root',
  templateUrl: 'app.component.html',
  styleUrls: ['app.component.scss'],
  standalone: false,
})
export class AppComponent implements OnInit, OnDestroy {
  paginas = [
    { titulo: 'Mis Tareas', ruta: '/home', icono: 'list-outline' },
    { titulo: 'Periféricos', ruta: '/perifericos', icono: 'hardware-chip-outline' },
    { titulo: 'Diagnóstico', ruta: '/diagnostico', icono: 'bug-outline' },
    { titulo: 'Acerca de', ruta: '/acerca', icono: 'information-circle-outline' },
  ];

  sesion: SesionUsuario | null = null;

  private suscripcion?: Subscription;

  private readonly auth = inject(AuthService);
  private readonly tareas = inject(TareaService);
  private readonly router = inject(Router);
  private readonly alertCtrl = inject(AlertController);

  constructor() {
    addIcons({
      listOutline,
      hardwareChipOutline,
      informationCircleOutline,
      bugOutline,
      logOutOutline,
    });
  }

  ngOnInit(): void {
    this.suscripcion = this.auth.sesion$.subscribe((sesion) => (this.sesion = sesion));
  }

  ngOnDestroy(): void {
    this.suscripcion?.unsubscribe();
  }

  /**
   * Cierra la sesión tras confirmar. Además de borrar la clave de cifrado,
   * vacía la lista en memoria: de lo contrario las tareas del usuario anterior
   * seguirían visibles hasta la siguiente carga.
   */
  async confirmarCierreDeSesion(): Promise<void> {
    const alerta = await this.alertCtrl.create({
      header: 'Cerrar sesión',
      message:
        'Tus tareas quedan cifradas en este dispositivo. Tendrás que escribir tu contraseña para volver a abrirlas.',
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
    await this.router.navigateByUrl('/login', { replaceUrl: true });
  }
}
